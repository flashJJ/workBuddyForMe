import { beforeEach, describe, expect, it, vi } from 'vitest';

// 只替换引擎工厂（避免在单测里真实加载 325MB 模型），其余 @wbfm/voice 导出保持真实
const h = vi.hoisted(() => ({
  create: vi.fn(),
  synth: vi.fn(),
  dispose: vi.fn(),
  /** 模型文件缺失清单（空数组=就绪）；只影响 tts */
  ttsMissing: [] as string[],
}));

vi.mock('../voice-model-files', () => ({
  listMissingModelFiles: (_list: unknown, _settings: unknown, kind: string) =>
    kind === 'tts' ? h.ttsMissing : [],
}));

vi.mock('@wbfm/voice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@wbfm/voice')>()),
  // 运行时经工厂构造引擎（默认 worker 模式）；单测替换工厂避免加载真实模型
  createSherpaTtsEngine: h.create,
}));

import { makeRuntime } from './voice-runtime-fixtures';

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
