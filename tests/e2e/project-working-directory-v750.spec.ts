import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { resetE2eData } from './reset';
import { waitForHydrated } from './utils';

/**
 * v7.49/v7.50 真机验收：真实 Next 服务 + 真实文件系统 + 真实知识库链路。
 * 覆盖顶层条目只读预览（文本 / 空文件 / 二进制失败显示）与显式勾选导入知识库，
 * 以及路径穿越 / 符号链接 / 超大 / 不支持类型等服务端边界。
 */

const KB_NAME = 'v750 工作目录验收库';
const PROJECT_NAME = 'v750 验收项目';
const NOTE_NAME = '验收笔记.md';
const NOTE_CONTENT = '# 验收笔记\n\n真实工作目录预览与导入验收。\n';
const NOTES_NAME = 'notes.txt';
const NOTES_CONTENT = 'plain text line\nsecond line\n';
const BIG_BYTES = 128 * 1024 + 1;

let rootDir = '';
let outsideDir = '';
let projectId = '';
let kbId = '';

interface DataEnvelope<T> {
  data: T;
}

async function readData<T>(
  response: Awaited<ReturnType<APIRequestContext['get']>>,
): Promise<T> {
  expect(response.ok(), `${response.url()} -> ${response.status()} ${await response.text()}`).toBeTruthy();
  return ((await response.json()) as DataEnvelope<T>).data;
}

async function seedProviderAndModels(request: APIRequestContext): Promise<void> {
  const provider = await readData<{ id: string }>(
    await request.post('/api/providers', {
      data: {
        name: 'v750 Mock 供应商',
        protocol: 'openai-compatible',
        baseUrl: 'http://mock.local/v1',
        apiKey: 'sk-v750-mock',
      },
    }),
  );
  const chatModel = await readData<{ id: string }>(
    await request.post(`/api/providers/${provider.id}/models`, {
      data: { modelId: 'mock-chat', capabilities: ['chat'] },
    }),
  );
  const embedModel = await readData<{ id: string }>(
    await request.post(`/api/providers/${provider.id}/models`, {
      data: { modelId: 'mock-embed', capabilities: ['embedding'] },
    }),
  );
  const settings = await request.put('/api/settings', {
    data: {
      defaultChatModelId: chatModel.id,
      defaultEmbeddingModelId: embedModel.id,
      selfMemoryEnabled: false,
    },
  });
  expect(settings.ok(), `保存设置失败：${settings.status()}`).toBeTruthy();
}

test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  rootDir = mkdtempSync(join(tmpdir(), 'wbfm-v750-real-'));
  outsideDir = mkdtempSync(join(tmpdir(), 'wbfm-v750-outside-'));
  mkdirSync(join(rootDir, 'subdir'));
  writeFileSync(join(rootDir, NOTE_NAME), NOTE_CONTENT, 'utf8');
  writeFileSync(join(rootDir, NOTES_NAME), NOTES_CONTENT, 'utf8');
  writeFileSync(join(rootDir, 'empty.txt'), '');
  writeFileSync(join(rootDir, 'binary.txt'), Buffer.from([0, 1, 2, 3]));
  writeFileSync(join(rootDir, 'image.png'), 'png');
  writeFileSync(join(rootDir, 'big.txt'), Buffer.alloc(BIG_BYTES, 0x61));
  writeFileSync(join(outsideDir, 'secret.txt'), 'outside secret');
  symlinkSync(outsideDir, join(rootDir, 'linked.txt'), 'junction');

  await seedProviderAndModels(request);
  kbId = (await readData<{ id: string }>(
    await request.post('/api/knowledge-bases', { data: { name: KB_NAME } }),
  )).id;
  projectId = (await readData<{ id: string }>(
    await request.post('/api/projects', {
      data: { name: PROJECT_NAME, workingDirectory: rootDir, knowledgeBaseIds: [kbId] },
    }),
  )).id;
});

test.afterAll(() => {
  for (const dir of [rootDir, outsideDir]) {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

test('v7.49/v7.50 项目概览：顶层文本预览、显式勾选导入与真实知识库摄入', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const previewRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/working-directory/preview')) previewRequests.push(req.url());
  });

  await page.goto('/chat');
  await waitForHydrated(page);
  await expect(page.getByTestId(`project-section-${projectId}`)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId(`project-more-${projectId}`).click();
  await page.getByTestId(`project-overview-${projectId}`).click();
  await expect(page.getByTestId('project-overview-dialog')).toBeVisible();
  await expect(page.getByTestId('project-overview-working-dir-entries')).toBeHidden();

  await page.getByTestId('project-overview-working-dir-preview').click();
  await expect(page.getByTestId(`project-overview-working-dir-entry-${NOTE_NAME}`)).toBeVisible();
  expect(previewRequests).toHaveLength(0);

  // v7.50：仅可预览顶层文本文件显示预览按钮；目录 / 超限 / 非文本 / 符号链接不显示
  await expect(page.getByTestId(`project-overview-working-dir-preview-file-${NOTE_NAME}`)).toBeVisible();
  await expect(page.getByTestId(`project-overview-working-dir-preview-file-${NOTES_NAME}`)).toBeVisible();
  await expect(page.getByTestId('project-overview-working-dir-preview-file-empty.txt')).toBeVisible();
  for (const name of ['image.png', 'big.txt', 'subdir', 'linked.txt']) {
    await expect(page.getByTestId(`project-overview-working-dir-preview-file-${name}`)).toHaveCount(0);
  }
  // v7.49：仅受支持文档类型且非空文件显示导入勾选；目录 / 符号链接 / 非文档 / 空文件不显示
  for (const name of [NOTE_NAME, NOTES_NAME]) {
    await expect(page.getByTestId(`project-overview-working-dir-select-${name}`)).toBeVisible();
  }
  for (const name of ['image.png', 'empty.txt', 'subdir', 'linked.txt']) {
    await expect(page.getByTestId(`project-overview-working-dir-select-${name}`)).toHaveCount(0);
  }

  // 文本预览：只读展示真实文件内容
  await page.getByTestId(`project-overview-working-dir-preview-file-${NOTE_NAME}`).click();
  await expect(page.getByTestId('project-overview-working-dir-preview-title')).toHaveText(
    `文件预览：${NOTE_NAME}`,
  );
  await expect(page.getByTestId('project-overview-working-dir-preview-content')).toContainText(
    '真实工作目录预览与导入验收。',
  );
  // 二进制与空文件的真实服务端失败 / 空态展示
  await page.getByTestId('project-overview-working-dir-preview-file-binary.txt').click();
  await expect(page.getByTestId('project-overview-working-dir-preview-error')).toContainText(
    '文件不是可预览的 UTF-8 文本',
  );
  await page.getByTestId('project-overview-working-dir-preview-file-empty.txt').click();
  await expect(page.getByTestId('project-overview-working-dir-preview-empty')).toContainText(
    '文件为空',
  );
  await page.getByTestId('project-overview-working-dir-preview-close').click();
  await expect(page.getByTestId('project-overview-working-dir-preview-panel')).toBeHidden();

  // v7.49：显式勾选两个文件导入已绑定知识库
  await page.getByTestId(`project-overview-working-dir-select-${NOTE_NAME}`).check();
  await page.getByTestId(`project-overview-working-dir-select-${NOTES_NAME}`).check();
  const submit = page.getByTestId('project-overview-working-dir-import-submit');
  await expect(submit).toBeEnabled();
  await expect(submit).toHaveText('导入所选（2）');
  await submit.click();
  await expect(
    page.getByTestId(`project-overview-working-dir-import-result-${NOTE_NAME}`),
  ).toContainText('已加入导入队列');
  await expect(
    page.getByTestId(`project-overview-working-dir-import-result-${NOTES_NAME}`),
  ).toContainText('已加入导入队列');
  await expect(submit).toBeDisabled();

  // 真实知识库链路：两条文档登记并完成嵌入摄入
  await expect
    .poll(
      async () => {
        const docs = await readData<Array<{ filename: string; status: string }>>(
          await request.get(`/api/knowledge-bases/${kbId}/documents`),
        );
        const names = docs.map((doc) => doc.filename).sort();
        const indexed = docs.filter((doc) => doc.status === 'indexed').length;
        return names.join(',') === [NOTE_NAME, NOTES_NAME].sort().join(',') && indexed === 2;
      },
      { timeout: 30_000, intervals: [500, 1_000] },
    )
    .toBe(true);

  // 再次导入相同内容 → 真实 duplicate 反馈
  await page.getByTestId(`project-overview-working-dir-select-${NOTES_NAME}`).check();
  await submit.click();
  await expect(
    page.getByTestId(`project-overview-working-dir-import-result-${NOTES_NAME}`),
  ).toContainText('知识库中已存在相同内容的文档');

  // 服务端真实边界：路径穿越 422、符号链接 / 超大 / 不支持类型按失败码返回
  const traversal = await request.get(
    `/api/projects/${projectId}/working-directory/preview?name=${encodeURIComponent('../secret.txt')}`,
  );
  expect(traversal.status()).toBe(422);
  for (const [name, code] of [
    ['linked.txt', 'symlink'],
    ['big.txt', 'too_large'],
    ['image.png', 'unsupported_type'],
  ] as const) {
    const result = await readData<{ available: boolean; code: string | null; content: null }>(
      await request.get(
        `/api/projects/${projectId}/working-directory/preview?name=${encodeURIComponent(name)}`,
      ),
    );
    expect(result).toMatchObject({ available: false, code, content: null });
  }
  expect(readFileSync(join(rootDir, NOTE_NAME), 'utf8')).toBe(NOTE_CONTENT);
});
