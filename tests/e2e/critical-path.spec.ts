import { expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { chooseOption, waitForHydrated } from './utils';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resetE2eData } from './reset';

// 文件级隔离：任何 spec 单独/乱序运行都从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

/**
 * 关键路径 E2E（TR-34.1）：服务器以 WBFM_MOCK_AI=1 启动，
 * 供应商/模型调用全部命中进程内 mock，链路（含 RAG 检索）真实走数据库与 SSE。
 * 场景串行依赖：供应商 → 助手 → 对话 → 知识库 → RAG 引用。
 */

const DOC_FILENAME = '量子咖啡机-说明.md';
const DOC_CONTENT =
  '量子咖啡机支持语音唤醒与手机联动。'.repeat(20) +
  '量子咖啡机的保修期为两年，保修期内可免费更换研磨组件。'.repeat(20);

// 1×1 合法 PNG（浏览器 canvas 压缩链路需要可解码图片）
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test.describe.serial('WorkBuddyForMe 关键路径', () => {
  test('① 配置供应商与模型，连接测试成功', async ({ page }) => {
    // v7.14 普通模式默认 6 卡：深链直达供应商面板（自动切高级并挂载 base 分组）
    await page.goto('/settings#panel-providers');
    await waitForHydrated(page);

    await page.getByRole('button', { name: '新增供应商' }).click();
    await page.getByLabel('名称').fill('Mock 供应商');
    await page.getByLabel('Base URL').fill('http://mock.local/v1');
    await page.getByLabel('API Key').fill('sk-mock-1234567890');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('供应商已创建')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mock 供应商' })).toBeVisible();

    // 添加对话模型 mock-chat（默认勾选「对话」能力）
    await page.locator('[id^="model-id-"]').fill('mock-chat');
    await page.getByRole('button', { name: '添加', exact: true }).click();
    await expect(page.getByText('已添加模型 mock-chat')).toBeVisible();

    // 添加向量模型 mock-embed：切换能力勾选后提交
    await page.locator('[id^="model-id-"]').fill('mock-embed');
    await page.getByLabel('对话', { exact: true }).uncheck();
    await page.getByLabel('向量', { exact: true }).check();
    await page.getByRole('button', { name: '添加', exact: true }).click();
    await expect(page.getByText('已添加模型 mock-embed')).toBeVisible();

    // 连接测试（mock testConnection 恒成功）；设置页另有搜索服务的「测试连接」，需限定供应商卡片
    await page
      .locator('[data-testid^="provider-card-"]')
      .getByRole('button', { name: '测试连接' })
      .click();
    await expect(page.getByText('连接成功')).toBeVisible();

    // 设为默认对话/向量模型
    await chooseOption(page, page.getByLabel('默认对话模型'), 'mock-chat（mock-chat）');
    await chooseOption(page, page.getByLabel('默认向量模型（知识库）'), 'mock-embed（mock-embed）');
    await expect(page.getByText('设置已保存').first()).toBeVisible();
  });

  test('② 创建自定义助手', async ({ page }) => {
    await page.goto('/assistants');

    await page.getByRole('button', { name: '新建助手' }).click();
    await page.getByLabel('名称').fill('知识助手');
    await page.getByLabel('系统提示词（人设）').fill('你是严谨的私人知识助手，回答需给出依据。');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('助手已创建')).toBeVisible();
    await expect(page.getByRole('heading', { name: '知识助手' })).toBeVisible();
  });

  test('③ 新建对话：流式收发与中途停止', async ({ page }) => {
    await page.goto('/chat');

    // 正常流式收发
    await page.getByLabel('消息输入框').fill('你好，介绍一下你自己');
    await page.getByLabel('消息输入框').press('Enter');
    await expect(page.getByText(/mock 模型/).first()).toBeVisible();
    // v2.4 M5：首字延迟本地指标可见（本地计时，分档与首启自检同口径）
    await expect(page.getByTestId('first-token-metric').last()).toContainText(/首字/);

    // 长回复期间点击停止，助手消息出现「已停止」标记
    await page.getByLabel('消息输入框').fill('请长回答：详细说说工作台规划');
    await page.getByLabel('消息输入框').press('Enter');
    await page.getByRole('button', { name: /停止生成/ }).click();
    await expect(page.getByText('已停止').first()).toBeVisible();
    // 停止后输入区恢复可用
    await expect(page.getByRole('button', { name: '发送消息' })).toBeVisible();
  });

  test('④ 创建知识库并上传文档至 indexed', async ({ page }) => {
    await page.goto('/knowledge');

    await page.getByRole('button', { name: '+ 新建知识库' }).click();
    await page.getByLabel('名称').fill('产品资料库');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('知识库已创建')).toBeVisible();

    // v2.3 起内置知识库模板（产品需求/会议纪要/研究资料）会先播种，侧栏默认选中的是
    // 首个库而非新建库；上传前显式选中「产品资料库」，否则文档会落进模板库
    await page.getByRole('button', { name: '产品资料库' }).first().click();
    await expect(page.getByRole('heading', { name: '产品资料库' })).toBeVisible();

    await page
      .getByLabel('选择文档上传')
      .setInputFiles({
        name: DOC_FILENAME,
        mimeType: 'text/markdown',
        buffer: Buffer.from(DOC_CONTENT, 'utf-8'),
      });
    await expect(page.getByText(`已上传 ${DOC_FILENAME}`)).toBeVisible();
    const documentList = page.getByTestId('document-list');
    await expect(documentList.getByText(DOC_FILENAME)).toBeVisible();
    await expect(documentList.getByText('已索引', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(documentList.getByText(/个分片/)).toBeVisible();
  });

  test('⑤ RAG 提问：回答基于资料并展示引用', async ({ page }) => {
    // 编辑助手绑定知识库
    await page.goto('/assistants');
    await page.getByRole('button', { name: '编辑' }).last().click();
    await page.getByRole('checkbox', { name: '产品资料库' }).check();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('助手已更新')).toBeVisible();

    await page.goto('/chat');
    await chooseOption(page, page.getByLabel('切换助手'), '🤖 知识助手');
    await page.getByLabel('消息输入框').fill('量子咖啡机的保修期是多久？');
    await page.getByLabel('消息输入框').press('Enter');

    // mock 从「参考资料」回显依据，且引用来源为上传文档
    await expect(page.getByText(/根据检索到的资料/)).toBeVisible();
    const citations = page.getByTestId('citations');
    await expect(citations).toBeVisible();
    // 命中 >3 条时引用列表折叠；流式期间引用分批到达 + meta 回填可能重挂载，
    // 展开态存在竞态。轮询保证最终列表已展开且文件名可见
    await expect(async () => {
      const toggle = citations.getByTestId('citations-toggle');
      if (await toggle.count()) {
        const expanded = await toggle.getAttribute('aria-expanded');
        if (expanded !== 'true') await toggle.click();
      }
      await expect(citations.getByText(DOC_FILENAME).first()).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 15_000 });
  });

  test('⑥ 视觉对话：添加视觉模型并附加图片，mock 识别图片', async ({ page }) => {
    // v7.14 普通模式默认 6 卡：深链直达供应商面板
    await page.goto('/settings#panel-providers');

    // 新增同时具备对话/视觉能力的模型（默认勾「对话」，再勾「视觉」）
    await page.locator('[id^="model-id-"]').last().fill('mock-vision');
    await page.getByLabel('视觉', { exact: true }).check();
    await page.getByRole('button', { name: '添加', exact: true }).last().click();
    await expect(page.getByText('已添加模型 mock-vision')).toBeVisible();

    await chooseOption(page, page.getByLabel('默认对话模型'), 'mock-vision（mock-vision）');
    await expect(page.getByText('设置已保存').first()).toBeVisible();

    await page.goto('/chat');
    await page.getByRole('button', { name: '附加图片' }).waitFor();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'shot.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    });
    await expect(page.getByTestId('attachment-previews')).toBeVisible();

    await page.getByLabel('消息输入框').fill('这是什么');
    await page.getByLabel('消息输入框').press('Enter');

    // mock 视觉模型确定性回复 + 用户消息图片回流渲染
    await expect(page.getByText(/已查看 1 张图片/).first()).toBeVisible();
    await expect(page.getByTestId('message-images').getByTestId('message-image')).toBeVisible();
  });

  test('⑦ 分享对话：Markdown/HTML 导出含角色标注、水印且密钥已脱敏', async ({ page }) => {
    await page.goto('/chat');
    // 新对话里夹带一把「密钥」，导出文件中必须被脱敏
    await page.getByLabel('消息输入框').fill('我的密钥是 sk-testABCDEF123456 请注意保密');
    await page.getByLabel('消息输入框').press('Enter');
    await expect(page.getByText(/mock 模型/).first()).toBeVisible();

    const saveAndRead = async (download: import('@playwright/test').Download): Promise<string> => {
      const target = join(mkdtempSync(join(tmpdir(), 'wbfm-share-')), download.suggestedFilename());
      await download.saveAs(target);
      return readFileSync(target, 'utf-8');
    };

    await expect(page.getByTestId('share-conversation-button')).toBeEnabled();
    await page.getByTestId('share-conversation-button').click();
    await expect(page.getByRole('heading', { name: '分享对话' })).toBeVisible();

    // Markdown 导出
    const mdDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('share-format-markdown').click();
    const md = await saveAndRead(await mdDownloadPromise);
    expect(md).toContain('### 🧑 用户');
    expect(md).toContain('[REDACTED]');
    expect(md).not.toContain('sk-testABCDEF123456');
    expect(md).toMatch(/由 WorkBuddyForMe v\d+\.\d+\.\d+ 生成/);

    // HTML 导出（成功后弹窗自动关闭，重新打开）
    await page.getByTestId('share-conversation-button').click();
    const htmlDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('share-format-html').click();
    const html = await saveAndRead(await htmlDownloadPromise);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<style>');
    expect(html).not.toContain('<link');
    expect(html).not.toContain('sk-testABCDEF123456');
    expect(html).toContain('[REDACTED]');
  });
});
