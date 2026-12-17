// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoiceOwnerEvent, VoiceWindowRole, WbfmVoiceBridge } from '@wbfm/shared/pet';
import { useStageVoice } from './use-stage-voice';

const playback = vi.hoisted(() => ({
  enqueue: vi.fn(),
  cancel: vi.fn(),
  waitDrained: vi.fn(async () => undefined),
  getLevel: vi.fn(() => 0),
  unlock: vi.fn(),
  speaking: false,
}));

vi.mock('@/features/voice/runtime', () => ({
  useVoicePlayback: () => playback,
}));
vi.mock('@/features/events/ui', () => ({
  wavToVoiceFrame: vi.fn(() => ({ pcm: new ArrayBuffer(8) })),
}));

function response(ok: boolean): Response {
  return { ok, arrayBuffer: vi.fn(async () => new ArrayBuffer(8)) } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);
});

afterEach(() => {
  delete window.wbfm?.voice;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function makeVoiceBridge() {
  let onOwner: ((event: VoiceOwnerEvent) => void) | null = null;
  const claim = vi.fn(async () => ({
    granted: true, ownerId: 'stage' as VoiceWindowRole, epoch: 1,
  }));
  const bridge: WbfmVoiceBridge = {
    claim,
    release: vi.fn(async () => undefined),
    getState: vi.fn(async () => ({ ownerId: 'main' as VoiceWindowRole, epoch: 0 })),
    onOwner: vi.fn((cb) => {
      onOwner = cb;
      return () => { onOwner = null; };
    }),
  };
  return { bridge, claim, emit: (event: VoiceOwnerEvent) => onOwner?.(event) };
}

describe('useStageVoice failure release', () => {
  it('网络 reject、TTS 非 2xx 与空 WAV 都返回 failed，不向调用方抛出', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    const { result } = renderHook(() => useStageVoice());

    await expect(result.current.speak('第一句', 'vrm:a')).resolves.toBe('failed');
    fetchMock.mockResolvedValueOnce(response(false));
    await expect(result.current.speak('第二句', 'vrm:a')).resolves.toBe('failed');

    const { wavToVoiceFrame } = await import('@/features/events/ui');
    vi.mocked(wavToVoiceFrame).mockReturnValueOnce(null);
    fetchMock.mockResolvedValueOnce(response(true));
    await expect(result.current.speak('第三句', 'vrm:a')).resolves.toBe('failed');
    expect(playback.enqueue).not.toHaveBeenCalled();
  });

  it('204 表示无可朗读内容：返回 silent，不解析 WAV/入队', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 204 });
    const { result } = renderHook(() => useStageVoice());
    await expect(result.current.speak('……', 'vrm:a')).resolves.toBe('silent');
    expect(playback.enqueue).not.toHaveBeenCalled();
  });

  it('播放队列 waitDrained reject 也收敛为 failed，停止后新一句可继续', async () => {
    fetchMock.mockResolvedValue(response(true));
    playback.waitDrained.mockRejectedValueOnce(new Error('audio blocked'));
    const { result } = renderHook(() => useStageVoice());

    await expect(result.current.speak('被阻塞', 'vrm:a')).resolves.toBe('failed');
    expect(playback.enqueue).toHaveBeenCalledTimes(1);

    playback.waitDrained.mockResolvedValueOnce(undefined);
    await expect(result.current.speak('下一句', 'vrm:a')).resolves.toBe('played');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('停止会 abort 在途请求并 cancel 唯一播放队列，旧请求返回 canceled', async () => {
    let rejectFetch!: (error: unknown) => void;
    fetchMock.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFetch = reject; }));
    const { result } = renderHook(() => useStageVoice());

    const speaking = result.current.speak('将被停止', 'vrm:a');
    act(() => result.current.stop());
    rejectFetch(new DOMException('Aborted', 'AbortError'));
    await expect(speaking).resolves.toBe('canceled');
    expect(playback.cancel).toHaveBeenCalled();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
  });
});

describe('v7.71 U6-1：舞台跨窗语音出口租约', () => {
  it('打开舞台即 claim；被拒绝时发言返回 failed 且不请求 TTS/不入队', async () => {
    const fake = makeVoiceBridge();
    fake.claim.mockResolvedValue({ granted: false, ownerId: 'main', epoch: 0 });
    window.wbfm = { ...window.wbfm, voice: fake.bridge };
    fetchMock.mockResolvedValue(response(true));
    const { result } = renderHook(() => useStageVoice());
    await act(async () => { await Promise.resolve(); });
    expect(fake.claim).toHaveBeenCalled();

    await expect(result.current.speak('被拒台词', 'vrm:a')).resolves.toBe('failed');
    expect(fake.claim).toHaveBeenCalledWith(expect.objectContaining({ reason: 'send' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(playback.enqueue).not.toHaveBeenCalled();
  });

  it('其他窗口抢占出口时中止在途合成并停播，旧请求返回 canceled', async () => {
    const fake = makeVoiceBridge();
    window.wbfm = { ...window.wbfm, voice: fake.bridge };
    let rejectFetch!: (error: unknown) => void;
    fetchMock.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFetch = reject; }));
    const { result } = renderHook(() => useStageVoice());
    await act(async () => { await Promise.resolve(); });

    const speaking = result.current.speak('被抢占的台词', 'vrm:a');
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => fake.emit({ ownerId: 'main', epoch: 2, state: 'revoked' }));
    expect(playback.cancel).toHaveBeenCalled();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
    rejectFetch(new DOMException('Aborted', 'AbortError'));
    await expect(speaking).resolves.toBe('canceled');
  });
});
