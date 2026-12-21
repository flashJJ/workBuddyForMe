// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  BUILTIN_CHARACTER_VOICE_PRESETS,
  DEFAULT_VOICE_SETTINGS,
  type VoiceProfilesView,
} from '@wbfm/shared/schemas';
import { renderWithProviders } from '@/test/render';
import { CharacterVoiceCards } from './character-voice-cards';

function ok(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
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
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    savedProfiles = {};
    putBodies = [];
    fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/api/voice/profiles') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as {
          avatarModelId: string;
          profile: Record<string, unknown> | null;
        };
        putBodies.push(body);
        if (body.profile === null) delete savedProfiles[body.avatarModelId];
        else savedProfiles[body.avatarModelId] = body.profile as never;
        return Promise.resolve(ok(view(savedProfiles)));
      }
      if (url.endsWith('/api/voice/profiles')) {
        return Promise.resolve(ok(view(savedProfiles)));
      }
      return Promise.resolve(ok({}));
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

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

  it('Melo 单声模型显示说明但仍可调角色语速；响应格式异常不崩溃', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(ok({ presets: 'broken' })));
    renderWithProviders(
      <CharacterVoiceCards settings={{ ...DEFAULT_VOICE_SETTINGS, ttsModel: 'melo' }} ttsReady={false} />,
    );
    expect(await screen.findByTestId('character-voice-section')).toBeVisible();
    expect(await screen.findByText(/角色声音卡读取失败|voice profiles response invalid/)).toBeVisible();
  });
});
