// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { renderWithProviders } from '@/test/render';
import { useVoicePreviewPlayer } from '../preview/use-voice-preview-player';
import { TtsPreview } from '../tts-preview';
import { AvatarVoicePreview } from '../avatar-voice-preview';

const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

const server = setupMsw([
  http.post('*/api/voice/tts', () => new HttpResponse(new Uint8Array([1, 2, 3]), { status: 200 })),
]);

class MockAudio {
  static instances: MockAudio[] = [];
  static playImpl: () => Promise<void> = () => Promise.resolve();
  src: string;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  pause = vi.fn();
  play = vi.fn(() => MockAudio.playImpl());
  constructor(src: string) {
    this.src = src;
    MockAudio.instances.push(this);
  }
}

const createObjectURL = vi.fn(() => 'blob:mock');
const revokeObjectURL = vi.fn();
let sequence = 0;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
const originalAudio = (globalThis as { Audio?: unknown }).Audio;

function restoreUrlMethod(name: 'createObjectURL' | 'revokeObjectURL', original: unknown) {
  if (typeof original === 'function') {
    Object.defineProperty(URL, name, { configurable: true, writable: true, value: original });
  } else {
    delete (URL as unknown as Record<string, unknown>)[name];
  }
}

describe('v7.70 语音试听播放器生命周期', () => {
  beforeEach(() => {
    MockAudio.instances = [];
    MockAudio.playImpl = () => Promise.resolve();
    sequence = 0;
    createObjectURL.mockReset();
    createObjectURL.mockImplementation(() => `blob:mock-${++sequence}`);
    revokeObjectURL.mockReset();
    Object.defineProperty(globalThis, 'Audio', { configurable: true, writable: true, value: MockAudio });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectURL });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'Audio', { configurable: true, writable: true, value: originalAudio });
    restoreUrlMethod('createObjectURL', originalCreate);
    restoreUrlMethod('revokeObjectURL', originalRevoke);
  });

  it('hook：播放中卸载会暂停并回收当前 object URL', async () => {
    const { result, unmount } = renderHook(() => useVoicePreviewPlayer());
    await act(async () => {
      await result.current.play('blob:one');
    });
    expect(result.current.playing).toBe(true);

    unmount();
    expect(MockAudio.instances[0]?.pause).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:one');
  });

  it('hook：播放被拒时回收 object URL 并复位 playing', async () => {
    MockAudio.playImpl = () => Promise.reject(new Error('blocked'));
    const { result } = renderHook(() => useVoicePreviewPlayer());
    await act(async () => {
      await expect(result.current.play('blob:blocked')).rejects.toThrow('blocked');
    });
    expect(MockAudio.instances[0]?.pause).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:blocked');
    expect(result.current.playing).toBe(false);
  });

  it('hook：新播放先停上一段并回收旧 URL；卸载后迟到 URL 直接回收', async () => {
    const { result, unmount } = renderHook(() => useVoicePreviewPlayer());
    await act(async () => {
      await result.current.play('blob:old');
    });
    await act(async () => {
      await result.current.play('blob:new');
    });
    expect(MockAudio.instances[0]?.pause).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:old');
    expect(result.current.playing).toBe(true);

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:new');
    const before = MockAudio.instances.length;
    await act(async () => {
      await result.current.play('blob:late');
    });
    expect(MockAudio.instances.length).toBe(before);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:late');
  });

  it('TtsPreview：播放中卸载会暂停并回收 URL', async () => {
    const view = renderWithProviders(<TtsPreview ready speakerId={1} />);
    fireEvent.click(screen.getByTestId('tts-preview-button'));
    await waitFor(() => expect(MockAudio.instances).toHaveLength(1));
    const url = createObjectURL.mock.results[0]?.value as string;

    view.unmount();
    expect(MockAudio.instances[0]?.pause).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith(url);
  });

  it('AvatarVoicePreview：播放中卸载会暂停并回收 URL', async () => {
    const view = renderWithProviders(<AvatarVoicePreview sid={3} ready />);
    fireEvent.click(screen.getByTestId('avatar-voice-preview'));
    await waitFor(() => expect(MockAudio.instances).toHaveLength(1));
    const url = createObjectURL.mock.results[0]?.value as string;

    view.unmount();
    expect(MockAudio.instances[0]?.pause).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith(url);
  });
});
