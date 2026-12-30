// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  BUILTIN_CHARACTER_VOICE_PRESETS,
  DEFAULT_VOICE_SETTINGS,
  type VoiceProfilesView,
} from '@wbfm/shared/schemas';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { renderWithProviders } from '@/test/render';
import { CharacterVoiceCards } from './character-voice-cards';

const server = setupMsw();
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

function ok(data: unknown) {
  return HttpResponse.json({ success: true, data });
}

function view(profiles: VoiceProfilesView['profiles'] = {}): VoiceProfilesView {
  return {
    presets: BUILTIN_CHARACTER_VOICE_PRESETS,
    profiles,
    appDefaults: {
      ttsEngine: 'sherpa_onnx',
      ttsModel: 'kokoro',
      ttsSpeed: 1,
      ttsSpeakerId: 3,
      edgeVoice: DEFAULT_VOICE_SETTINGS.edgeVoice,
      tencentVoiceType: DEFAULT_VOICE_SETTINGS.tencentVoiceType,
    },
  };
}

describe('v7.13 CharacterVoiceCards', () => {
  let savedProfiles: VoiceProfilesView['profiles'];
  let putBodies: Array<{ avatarModelId: string; profile: unknown }>;

  beforeEach(() => {
    savedProfiles = {};
    putBodies = [];
    server.use(
      http.get('*/api/voice/profiles', () => ok(view(savedProfiles))),
      http.put('*/api/voice/profiles', async ({ request }) => {
        const body = await request.json() as {
          avatarModelId: string;
          profile: Record<string, unknown> | null;
        };
        putBodies.push(body);
        if (body.profile === null) delete savedProfiles[body.avatarModelId];
        else savedProfiles[body.avatarModelId] = body.profile as never;
        return ok(view(savedProfiles));
      }),
      http.all('*/api/*', () => ok({})),
    );
  });

  it('Kokoro 下展示角色音色与语速；保存/恢复默认调用 PUT', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <CharacterVoiceCards
        settings={{ ...DEFAULT_VOICE_SETTINGS, ttsModel: 'kokoro' }}
        ttsReady
      />,
    );

    expect(await screen.findByTestId('character-voice-section')).toBeVisible();
    expect(await screen.findByTestId('character-voice-sid')).toBeVisible();
    // 默认选中当前形象（DEFAULT_VOICE_SETTINGS.avatarModelId 为内置 VRM 雪团）
    expect(screen.getByTestId('character-voice-select')).toHaveTextContent('雪团');

    await user.click(screen.getByTestId('character-voice-save'));
    await waitFor(() =>
      expect(putBodies.at(-1)).toEqual({
        avatarModelId: 'vrm:builtin:xuetuan',
        profile: { speakerSid: null, edgeVoice: null, tencentVoiceType: null, speed: null },
      }),
    );

    await user.click(screen.getByTestId('character-voice-reset'));
    await waitFor(() =>
      expect(putBodies.at(-1)).toEqual({ avatarModelId: 'vrm:builtin:xuetuan', profile: null }),
    );
  });

  it('试听播放中卸载会暂停并回收 object URL', async () => {
    const instances: Array<{ pause: ReturnType<typeof vi.fn> }> = [];
    class MockAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      pause = vi.fn();
      play = vi.fn(() => Promise.resolve());
      constructor() {
        instances.push(this);
      }
    }
    const originalAudio = (globalThis as { Audio?: unknown }).Audio;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const create = vi.fn(() => 'blob:char-preview');
    const revoke = vi.fn();
    Object.defineProperty(globalThis, 'Audio', { configurable: true, writable: true, value: MockAudio });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: create });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revoke });
    server.use(
      http.post('*/api/voice/tts', () => new HttpResponse(new Uint8Array([1, 2, 3]), { status: 200 })),
    );
    try {
      const user = userEvent.setup();
      const view = renderWithProviders(
        <CharacterVoiceCards settings={{ ...DEFAULT_VOICE_SETTINGS, ttsModel: 'kokoro' }} ttsReady />,
      );
      await screen.findByTestId('character-voice-section');
      // 试听按钮随 profiles 查询就绪后才渲染，必须等待而不是同步查询（否则慢机会偶发找不到）
      await user.click(await screen.findByTestId('character-voice-preview'));
      await waitFor(() => expect(instances).toHaveLength(1));

      view.unmount();
      expect(instances[0]!.pause).toHaveBeenCalled();
      expect(revoke).toHaveBeenCalledWith('blob:char-preview');
    } finally {
      Object.defineProperty(globalThis, 'Audio', { configurable: true, writable: true, value: originalAudio });
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreate });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevoke });
    }
  });

  it('Melo 单声模型显示说明但仍可调角色语速；响应格式异常不崩溃', async () => {
    server.use(http.all('*/api/*', () => ok({ presets: 'broken' })));
    renderWithProviders(
      <CharacterVoiceCards settings={{ ...DEFAULT_VOICE_SETTINGS, ttsModel: 'melo' }} ttsReady={false} />,
    );
    expect(await screen.findByTestId('character-voice-section')).toBeVisible();
    expect(await screen.findByText(/角色声音卡读取失败|voice profiles response invalid/)).toBeVisible();
  });
});
