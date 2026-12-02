import { describe, expect, it } from 'vitest';
import { resolvePetChatVoiceGate } from './voice-priority';

const NONE = { quiet: false, muted: false, unfocused: false };

describe('v6.5 M0：私聊窗语音门控', () => {
  it('无抑制时 TTS 与主动搭话都允许', () => {
    expect(resolvePetChatVoiceGate(NONE)).toEqual({
      ttsAllowed: true,
      proactiveAllowed: true,
      suppressedBy: null,
    });
  });

  it('安静优先于窗口静音与失焦', () => {
    expect(resolvePetChatVoiceGate({ ...NONE, quiet: true, muted: true, unfocused: true })).toEqual({
      ttsAllowed: false,
      proactiveAllowed: false,
      suppressedBy: 'quiet',
    });
  });

  it('窗口静音优先于失焦', () => {
    expect(resolvePetChatVoiceGate({ ...NONE, muted: true, unfocused: true })).toEqual({
      ttsAllowed: false,
      proactiveAllowed: false,
      suppressedBy: 'muted',
    });
  });

  it('仅失焦只暂停主动搭话，手动朗读仍可用', () => {
    expect(resolvePetChatVoiceGate({ ...NONE, unfocused: true })).toEqual({
      ttsAllowed: true,
      proactiveAllowed: false,
      suppressedBy: 'unfocused',
    });
  });
});
