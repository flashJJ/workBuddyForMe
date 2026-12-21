import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import type { DatabaseInstance, SettingsRepository } from '@wbfm/database';

// 只替换引擎工厂（避免在单测里真实加载 325MB 模型），其余 @wbfm/voice 导出保持真实
const h = vi.hoisted(() => ({
  create: vi.fn(),
  synth: vi.fn(),
  dispose: vi.fn(),
  /** 模型文件缺失清单（空数组=就绪）；只影响 tts */
  ttsMissing: [] as string[],
}));

vi.mock('./voice-model-files', () => ({
  listMissingModelFiles: (_list: unknown, _settings: unknown, kind: string) =>
    kind === 'tts' ? h.ttsMissing : [],
}));

vi.mock('@wbfm/voice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@wbfm/voice')>()),
  // 运行时经工厂构造引擎（默认 worker 模式）；单测替换工厂避免加载真实模型
  createSherpaTtsEngine: h.create,
}));

import { VoiceRuntime } from './voice-runtime';

function makeRuntime(
  avatarModelId = 'mark',
  ttsModel: 'melo' | 'kokoro' = 'kokoro',
  db: DatabaseInstance = {} as DatabaseInstance,
) {
  const settings = {
    ...DEFAULT_VOICE_SETTINGS,
    avatarModelId,
    ttsModel,
    modelsDir: '/tmp/wbfm-voice-runtime-test',
  };
  const settingsRepo = {
    getJson: vi.fn(() => settings),
  } as unknown as SettingsRepository;
  const runtime = new VoiceRuntime(db, settingsRepo);
  return { runtime, settings };
}

describe('VoiceRuntime 角色声线解析', () => {
  beforeEach(() => {
    h.create.mockReset();
    h.synth.mockReset();
    h.dispose.mockReset();
    h.create.mockResolvedValue({ synthesize: h.synth, dispose: h.dispose });
    h.synth.mockResolvedValue({ samples: new Float32Array([0.1]), sampleRate: 24000 });
  });

  it('未显式传 sid：按当前 avatarModelId 的绑定声线合成（Mark → 58）', async () => {
    const { runtime } = makeRuntime('mark');
    await runtime.synthesize('你好，我是马克。');
    expect(h.synth).toHaveBeenCalledWith('你好，我是马克。', { speakerId: 58, speed: 1 });
  });

  it('切换角色后按新绑定合成（Mao → 32，Haru → 3）', async () => {
    const { runtime: mao } = makeRuntime('mao');
    await mao.synthesize('魔法时间');
    expect(h.synth).toHaveBeenLastCalledWith('魔法时间', { speakerId: 32, speed: 1 });

    const { runtime: haru } = makeRuntime('haru');
    await haru.synthesize('你好');
    expect(h.synth).toHaveBeenLastCalledWith('你好', { speakerId: 3, speed: 1 });
  });

  it('调用方显式 sid（请求 voice.speakerId / 试听）优先于角色绑定', async () => {
    const { runtime } = makeRuntime('mark');
    await runtime.synthesize('试听', 18);
    expect(h.synth).toHaveBeenCalledWith('试听', { speakerId: 18, speed: 1 });
  });

  it('导入 VRM 读取数据库绑定值；未绑定时回落默认角色', async () => {
    const db = {
      prepare: vi.fn(() => ({ get: vi.fn(() => ({ voice_sid: 58 })) })),
    } as unknown as DatabaseInstance;
    const { runtime } = makeRuntime('vrm:vrm-imported.vrm', 'kokoro', db);
    await runtime.synthesize('导入模型');
    expect(h.synth).toHaveBeenCalledWith('导入模型', { speakerId: 58, speed: 1 });

    const unboundDb = {
      prepare: vi.fn(() => ({ get: vi.fn(() => ({ voice_sid: null })) })),
    } as unknown as DatabaseInstance;
    const { runtime: fallback } = makeRuntime('vrm:vrm-imported.vrm', 'kokoro', unboundDb);
    await fallback.synthesize('未绑定');
    expect(h.synth).toHaveBeenLastCalledWith('未绑定', { speakerId: 3, speed: 1 });
  });

  it('v7.13：按角色声音卡解析（卡覆盖预设/语速），显式参数仍优先', async () => {
    const settings = {
      ...DEFAULT_VOICE_SETTINGS,
      avatarModelId: 'mark',
      ttsModel: 'kokoro' as const,
      modelsDir: '/tmp/wbfm-voice-runtime-test',
    };
    const profiles = { version: 1, profiles: { mark: { speakerSid: 18, speed: 1.4 } } };
    const settingsRepo = {
      getJson: vi.fn((key: string) => (key === 'voice-profiles' ? profiles : settings)),
      setJson: vi.fn(),
    } as unknown as SettingsRepository;
    const runtime = new VoiceRuntime({} as DatabaseInstance, settingsRepo);

    await runtime.synthesize('按角色卡');
    expect(h.synth).toHaveBeenLastCalledWith('按角色卡', { speakerId: 18, speed: 1.4 });
    await runtime.synthesize('显式优先', 58, 0.9);
    expect(h.synth).toHaveBeenLastCalledWith('显式优先', { speakerId: 58, speed: 0.9 });
    // 显式切换目标角色：haru 用内置预设 sid 3，不串用 mark 的卡
    await runtime.synthesize('换角色', undefined, undefined, 'haru');
    expect(h.synth).toHaveBeenLastCalledWith('换角色', { speakerId: 3, speed: 1 });
  });

  it('改语速不重建引擎，下一句按新速度合成', async () => {
    const { runtime, settings } = makeRuntime('haru', 'kokoro');
    await runtime.synthesize('第一句');
    settings.ttsSpeed = 1.5;
    await runtime.synthesize('第二句');

    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.synth).toHaveBeenLastCalledWith('第二句', { speakerId: 3, speed: 1.5 });
  });

  it('本地引擎返回 0 样本时抛错且不写缓存，下一次可重试', async () => {
    const { runtime } = makeRuntime('haru', 'kokoro');
    h.synth.mockResolvedValueOnce({ samples: new Float32Array(0), sampleRate: 24000 });
    const chunks: number[] = [];
    const pending = runtime.synthesizeStream('空音频', undefined, chunk => { chunks.push(chunk.samples.length); });
    await expect(pending).rejects.toThrow(/合成结果为空/);
    expect(chunks).toEqual([]);
    h.synth.mockResolvedValueOnce({ samples: new Float32Array([0.2]), sampleRate: 24000 });
    await expect(runtime.synthesize('空音频')).resolves.toMatchObject({ sampleRate: 24000 });
    expect(h.synth).toHaveBeenCalledTimes(2);
  });

  it('本地流式空分片不下发，最终空结果抛错', async () => {
    const { runtime } = makeRuntime('haru', 'kokoro');
    h.create.mockResolvedValue({ synthesize: h.synth, synthesizeStream: h.synth, dispose: h.dispose });
    h.synth.mockImplementation(async (_text, _opts, sink) => {
      sink?.({ samples: new Float32Array(0), sampleRate: 24000 });
      return { samples: new Float32Array(0), sampleRate: 24000 };
    });
    const chunks: number[] = [];
    await expect(runtime.synthesizeStream('空分片', undefined, chunk => { chunks.push(chunk.samples.length); }))
      .rejects.toThrow(/合成结果为空/);
    expect(chunks).toEqual([]);
  });

  it('相同短句命中缓存，不重复调用引擎', async () => {
    const { runtime } = makeRuntime('haru', 'kokoro');
    await runtime.synthesize('重复短句');
    await runtime.synthesize('重复短句');

    expect(h.synth).toHaveBeenCalledTimes(1);
  });

  it('引擎以 Kokoro 配置长驻创建（voices/espeak/双词典/中文 fst），且只创建一次', async () => {
    const { runtime } = makeRuntime('haru');
    await runtime.synthesize('第一句');
    await runtime.synthesize('第二句');
    expect(h.create).toHaveBeenCalledTimes(1);
    const opts = h.create.mock.calls[0]![0] as {
      config: {
        modelDir: string;
        speakerId: number;
        kokoro: { voices: string; dataDir: string; lexicon: string; ruleFsts: string };
      };
    };
    expect(opts.config.modelDir.replaceAll('\\', '/')).toContain('kokoro-multi-lang-v1_1');
    expect(opts.config.speakerId).toBe(DEFAULT_VOICE_SETTINGS.ttsSpeakerId);
    expect(opts.config.kokoro.voices.replaceAll('\\', '/')).toMatch(/kokoro-multi-lang-v1_1\/voices\.bin$/);
    expect(opts.config.kokoro.dataDir.replaceAll('\\', '/')).toMatch(/espeak-ng-data$/);
    expect(opts.config.kokoro.lexicon).toContain('lexicon-us-en.txt');
    expect(opts.config.kokoro.lexicon).toContain('lexicon-zh.txt');
    expect(opts.config.kokoro.ruleFsts).toContain('date-zh.fst');
    expect(opts.config.kokoro.ruleFsts).toContain('phone-zh.fst');
  });
});

describe('VoiceRuntime 启动预热', () => {
  beforeEach(() => {
    h.create.mockReset();
    h.synth.mockReset();
    h.dispose.mockReset();
    h.ttsMissing = [];
    h.create.mockResolvedValue({ synthesize: h.synth, dispose: h.dispose });
    h.synth.mockResolvedValue({ samples: new Float32Array([0.1]), sampleRate: 24000 });
  });

  it('模型就绪时预热一次并复用引擎（重复预热不再创建）', async () => {
    const { runtime } = makeRuntime('haru', 'kokoro');
    await expect(runtime.prewarmTts()).resolves.toBe(true);
    await expect(runtime.prewarmTts()).resolves.toBe(true);
    expect(h.create).toHaveBeenCalledTimes(1);
  });

  it('模型未下载时跳过预热且不创建引擎', async () => {
    h.ttsMissing = ['kokoro-multi-lang-v1_1/model.onnx'];
    const { runtime } = makeRuntime('haru', 'kokoro');
    await expect(runtime.prewarmTts()).resolves.toBe(false);
    expect(h.create).not.toHaveBeenCalled();
  });

  it('预热失败不抛出，且下一次预热可重试', async () => {
    h.create.mockRejectedValueOnce(new Error('worker boom'));
    const { runtime } = makeRuntime('haru', 'kokoro');
    await expect(runtime.prewarmTts()).resolves.toBe(false);
    await expect(runtime.prewarmTts()).resolves.toBe(true);
    expect(h.create).toHaveBeenCalledTimes(2);
  });

  it('invalidateTts 后重新预热会重建引擎', async () => {
    const { runtime } = makeRuntime('haru', 'kokoro');
    await expect(runtime.prewarmTts()).resolves.toBe(true);
    runtime.invalidateTts();
    await expect(runtime.prewarmTts()).resolves.toBe(true);

    expect(h.create).toHaveBeenCalledTimes(2);
  });

  it('并发首句只创建一个引擎：后到的调用复用正在进行的创建', async () => {
    const { runtime } = makeRuntime('haru', 'kokoro');
    await Promise.all([runtime.synthesize('并发第一句'), runtime.synthesize('并发第二句')]);

    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.synth).toHaveBeenCalledTimes(2);
  });

  it('预热与首句并发时也只创建一个引擎（启动期常见竞争）', async () => {
    const { runtime } = makeRuntime('haru', 'kokoro');
    await Promise.all([runtime.prewarmTts(), runtime.synthesize('启动首句')]);

    expect(h.create).toHaveBeenCalledTimes(1);
  });
});

describe('VoiceRuntime MeloTTS 单声引擎', () => {
  beforeEach(() => {
    h.create.mockReset();
    h.synth.mockReset();
    h.dispose.mockReset();
    h.create.mockResolvedValue({ synthesize: h.synth, dispose: h.dispose });
    h.synth.mockResolvedValue({ samples: new Float32Array([0.1]), sampleRate: 44100 });
  });

  it('ttsModel=melo：以 VITS 配置创建（无 kokoro 段，speakerId=0），只创建一次', async () => {
    const { runtime } = makeRuntime('haru', 'melo');
    await runtime.synthesize('第一句');
    await runtime.synthesize('第二句');
    expect(h.create).toHaveBeenCalledTimes(1);
    const opts = h.create.mock.calls[0]![0] as {
      spec: { id: string };
      config: { modelDir: string; speakerId: number; kokoro?: unknown };
    };
    expect(opts.spec.id).toBe('vits-melo-tts-zh_en');
    expect(opts.config.modelDir.replaceAll('\\', '/')).toContain('vits-melo-tts-zh_en');
    expect(opts.config.kokoro).toBeUndefined();
    expect(opts.config.speakerId).toBe(0);
  });

  it('MeloTTS 单说话人：调用方显式 sid 也强制为 0（角色绑定不生效）', async () => {
    const { runtime } = makeRuntime('mark', 'melo');
    await runtime.synthesize('你好，我是马克。', 58);
    expect(h.synth).toHaveBeenCalledWith('你好，我是马克。', { speakerId: 0, speed: 1 });
  });

  it('切换 ttsModel 并 invalidate 后：dispose 旧引擎并按新模型重建', async () => {
    const { runtime, settings } = makeRuntime('haru', 'kokoro');
    await runtime.synthesize('kokoro 句');
    expect(h.create).toHaveBeenCalledTimes(1);

    settings.ttsModel = 'melo';
    runtime.invalidateTts();
    await runtime.synthesize('melo 句');

    expect(h.dispose).toHaveBeenCalledTimes(1);
    expect(h.create).toHaveBeenCalledTimes(2);
    const second = h.create.mock.calls[1]![0] as {
      spec: { id: string };
      config: { kokoro?: unknown; speakerId: number };
    };
    expect(second.spec.id).toBe('vits-melo-tts-zh_en');
    expect(second.config.kokoro).toBeUndefined();
    expect(h.synth).toHaveBeenLastCalledWith('melo 句', { speakerId: 0, speed: 1 });
  });
});
