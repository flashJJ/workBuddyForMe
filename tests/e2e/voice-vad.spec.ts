import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { chooseOption, revealSettingsSection, waitForHydrated } from './utils';

import { resetE2eData } from './reset';

// 文件级隔离：任何 spec 单独/乱序运行都从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

/**
 * M4 免手持续聆听（VAD）E2E：
 * - /api/voice/* 拦截：模型恒就绪、ASR 恒返回固定文本（同 M2 策略）；
 * - 不依赖假麦克风的真实电平（fake device 默认近静音，VAD 永不触发），
 *   改为路由替换 vad-capture.worklet.js：确定性地产出「校准静音→语音→尾静音」
 *   帧序列，覆盖 AudioWorkletNode→检测器→段缓冲→ASR→自动发送的真实接线；
 * - 回声门控/打断的算法正确性由纯函数与 hook 单测密集覆盖，真机打断在 M4-6 验收。
 */

const ASR_TEXT = '这是免手模式自动发送的一句话';
const PROVIDER_NAME = 'VAD Mock 供应商';

/**
 * 清掉本规格创建的供应商：串行组失败重试会从 ① 重新开始，
 * 残留同名供应商会让标题断言命中多个元素（strict mode violation）并阻断重试。
 */
async function removeMockProviders(request: APIRequestContext): Promise<void> {
  const providers = (await request.get('/api/providers').then((r) => r.json())).data as Array<{
    id: string;
    name: string;
  }>;
  for (const provider of providers.filter((item) => item.name === PROVIDER_NAME)) {
    await request.delete(`/api/providers/${provider.id}`);
  }
}

const DEFAULT_SETTINGS = {
  ttsEnabled: false,
  ttsEngine: 'sherpa_onnx',
  ttsModel: 'kokoro',
  ttsSpeakerId: 0,
  ttsSpeed: 1,
  ttsNumThreads: 4,
  asrEnabled: false,
  asrEngine: 'sherpa_onnx',
  asrNumThreads: 4,
  inputMode: 'ptt',
  vadSensitivity: 'balanced',
  // v2.4 M3：对齐真实默认（= 「反应快」档 balanced + 600ms，M0 §4）
  vadSilenceMs: 600,
  modelMirrorBase: 'https://hf-mirror.com',
  modelsDir: null,
  avatarEnabled: false,
  avatarModelId: 'haru',
  petEnabled: false,
  petClickThrough: false,
  proactiveEnabled: false,
  proactiveIdleSeconds: 300,
};

const voiceSettings = { ...DEFAULT_SETTINGS };

function modelStatus() {
  const kokoroDl = { active: false, status: 'ready', bytesTotal: 394_000_000, bytesDone: 394_000_000, error: null };
  const meloDl = { active: false, status: 'ready', bytesTotal: 191_000_000, bytesDone: 191_000_000, error: null };
  return {
    asrReady: true,
    ttsReady: true,
    asrMissing: [],
    ttsMissing: [],
    asrTotalBytes: 239_549_735,
    ttsTotalBytes: 394_000_000,
    activeTtsModel: 'kokoro',
    ttsModels: [
      { model: 'kokoro', label: 'Kokoro 多角色声线（103 音色）', totalBytes: 394_000_000, ready: true, missing: [] },
      { model: 'melo', label: 'MeloTTS 中英女声（单声低延迟）', totalBytes: 191_000_000, ready: true, missing: [] },
    ],
    downloads: {
      asr: { active: false, status: 'ready', bytesTotal: 239_549_735, bytesDone: 239_549_735, error: null },
      tts: kokoroDl,
      ttsByModel: { kokoro: kokoroDl, melo: meloDl },
    },
  };
}

/**
 * 假 AudioWorklet 环境（addInitScript，在应用脚本前注入）：
 * Playwright 无法稳定拦截 addModule 的内部模块加载，fake mic 默认近静音，
 * 因此直接桩掉 AudioWorkletNode：addModule 空成功；节点收到 wbfm:start 握手后
 * 异步产出「25 帧校准静音(0.008)→12 帧语音(0.1)→40 帧尾静音(0.001)」，
 * 覆盖检测器→段缓冲→ASR→自动发送的真实接线（算法本身由纯函数单测覆盖）。
 */
const FAKE_WORKLET_ENV = `(() => {
  // serial 用例在同一 context 多次 addInitScript：只允许首个生效，避免原型被反复改写
  if (window.__vadEnvPatched) return;
  window.__vadEnvPatched = true;
  window.__vadFrames = 0;
  window.__vadStarts = 0;
  class FakePort {
    constructor() { this._h = null; }
    set onmessage(h) { this._h = h; }
    get onmessage() { return this._h; }
    start() {}
    addEventListener() {}
    removeEventListener() {}
    postMessage(msg) {
      if (!msg || msg.type !== 'wbfm:start') return;
      window.__vadStarts += 1;
      let i = 0;
      const total = 77;
      const emit = (rms) => {
        const pcm = new Float32Array(512).fill(rms);
        window.__vadFrames += 1;
        if (this._h) this._h({ data: { rms, pcm16k: pcm.buffer } });
      };
      const tick = () => {
        for (let k = 0; k < 8 && i < total; k += 1, i += 1) {
          emit(i < 25 ? 0.008 : i < 37 ? 0.1 : 0.001);
        }
        if (i < total) setTimeout(tick, 0);
      };
      setTimeout(tick, 0);
    }
  }
  class FakeWorkletNode {
    constructor() { this.port = new FakePort(); }
    connect() {}
    disconnect() {}
    addEventListener() {}
  }
  window.AudioWorkletNode = FakeWorkletNode;
  // 音频图全部由桩接管，麦克风轨道不参与断言：避免 CI 上假设备初始化慢/权限
  // 竞争导致整条管线不启动（该用例只验证 VAD 段到自动发送的接线）。
  if (navigator.mediaDevices) {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.resolve({ getTracks: () => [], getAudioTracks: () => [] });
  }
  const RealAudioContext = window.AudioContext || window.webkitAudioContext;
  if (RealAudioContext) {
    // 包装构造器：实例级覆盖（原型方法赋值在部分环境被原生描述符吞掉）
    const PatchedAudioContext = function PatchedAudioContext() {
      const ctx = new RealAudioContext();
      Object.defineProperty(ctx, 'audioWorklet', {
        configurable: true,
        value: { addModule: () => Promise.resolve() },
      });
      // headless 环境没有音频输出，AudioContext 可能长期停在 suspended；
      // resume() 在部分负载下不返回，会卡住整条采集管线。桩成 running。
      Object.defineProperty(ctx, 'state', { configurable: true, get: () => 'running' });
      ctx.resume = () => Promise.resolve();
      ctx.close = () => Promise.resolve();
      ctx.createMediaStreamSource = () => ({ connect() {}, disconnect() {} });
      return ctx;
    };
    PatchedAudioContext.prototype = RealAudioContext.prototype;
    window.AudioContext = PatchedAudioContext;
    window.webkitAudioContext = PatchedAudioContext;
  }
})();`;

async function mockVoiceRoutes(page: Page) {
  await page.route('**/api/voice/settings', async (route) => {
    const req = route.request();
    if (req.method() === 'PUT') Object.assign(voiceSettings, req.postDataJSON());
    await route.fulfill({ json: { success: true, data: { ...voiceSettings } } });
  });
  await page.route('**/api/voice/models/status', async (route) => {
    await route.fulfill({ json: { success: true, data: modelStatus() } });
  });
  await page.route('**/api/voice/models/download', async (route) => {
    await route.fulfill({ json: { success: true, data: { started: true } } });
  });
  await page.route('**/api/voice/asr', async (route) => {
    const body = route.request().postDataBuffer();
    expect(body?.toString('latin1')).toContain('RIFF');
    await route.fulfill({ json: { success: true, data: { text: ASR_TEXT, lang: 'zh' } } });
  });
}

test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
});

test.describe.serial('M4 免手持续聆听（VAD）', () => {
  test.beforeEach(async ({ context, page }) => {
    await context.addInitScript(FAKE_WORKLET_ENV);
    await mockVoiceRoutes(page);
  });

  test.afterAll(async ({ request }) => {
    await removeMockProviders(request);
  });

  test('① 准备对话模型（mock 供应商 + vad-chat）', async ({ page }) => {
    await removeMockProviders(page.request);
    await page.goto('/settings');
    await waitForHydrated(page);
    await revealSettingsSection(page, 'base');
    await page.getByRole('button', { name: '新增供应商' }).click();
    await page.getByLabel('名称').fill(PROVIDER_NAME);
    await page.getByLabel('Base URL').fill('http://mock.local/v1');
    await page.getByLabel('API Key').fill('sk-vad-mock');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByRole('heading', { name: PROVIDER_NAME }).waitFor();

    const card = page
      .locator('[data-testid^="provider-card-"]')
      .filter({ hasText: PROVIDER_NAME })
      .last();
    await card.locator('[id^="model-id-"]').fill('vad-chat');
    await card.getByRole('button', { name: '添加', exact: true }).click();
    await expect(page.getByText('已添加模型 vad-chat')).toBeVisible();
    await chooseOption(page, page.getByLabel('默认对话模型'), 'vad-chat（vad-chat）');
    await expect(page.getByText('设置已保存').first()).toBeVisible();
  });

  test('② 设置面板：开启语音输入并切到免手模式（PUT 落库）', async ({ page }) => {
    await page.goto('/settings');
    await revealSettingsSection(page, 'voice');
    await page.getByLabel(/启用语音输入/).check();
    expect(voiceSettings.asrEnabled).toBe(true);

    const vadButton = page.getByTestId('voice-input-mode-vad');
    await expect(vadButton).toBeVisible();
    await vadButton.click();
    expect(voiceSettings.inputMode).toBe('vad');
    // 选中态 + 默认「反应快」档；v2.4 M3：灵敏度/尾静音已退到「高级」（默认收起）
    await expect(vadButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('voice-vad-params')).toBeVisible();
    await expect(page.getByTestId('voice-profile-fast')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('voice-input-advanced')).toHaveCount(0);

    await page.getByTestId('voice-input-advanced-toggle').click();
    // v2.3：原生 select 已换 Radix，断言选中项文案而非表单值
    await expect(page.getByTestId('voice-vad-sensitivity')).toHaveText('均衡（大多数环境）');
  });

  test('③ 免手武装后自动聆听：VAD 段→ASR→消息自动发送并收到回复', async ({ page }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await expect(page.getByLabel('消息输入框')).toBeVisible();

    // 免手开关渲染且默认未武装
    const handsfree = page.getByTestId('handsfree-button');
    await expect(handsfree).toBeVisible();
    await expect(handsfree).toBeEnabled();
    await expect(handsfree).toHaveAttribute('data-state', 'off');

    // 先挂请求监听再武装：假帧序列会在点击后极短时间内走完并发出 ASR，
    // 点击后再 waitForRequest 会错过已经发生的请求（本地与 CI 均复现）。
    const asrReqPromise = page.waitForRequest((r) => r.url().includes('/api/voice/asr'), {
      timeout: 60_000,
    });

    // 武装即触发麦克风/worklet，假帧序列自动完成「聆听→识别→发送」
    await handsfree.click();
    await expect(handsfree).toHaveAttribute('aria-pressed', 'true');

    const asrReq = await asrReqPromise;
    expect(asrReq.method()).toBe('POST');

    await expect(page.getByText(ASR_TEXT).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/mock 模型/).first()).toBeVisible({ timeout: 30_000 });

    // 用完可关闭（关闭即停采集，下一例切回 PTT 验证按钮互换）
    await handsfree.click();
    await expect(handsfree).toHaveAttribute('data-state', 'off');
  });

  test('④ PTT 回归：切回按住说话后免手按钮消失、PTT 按钮出现', async ({ page }) => {
    voiceSettings.inputMode = 'ptt';
    await page.goto('/chat');
    await expect(page.getByTestId('handsfree-button')).toHaveCount(0);
    await expect(page.getByTestId('mic-button')).toBeVisible();
  });
});
