/**
 * v6.5 M0：私聊窗语音门控（纯函数）。
 *
 * 优先级固定：安静/勿扰 > 窗口静音 > 失焦降级。
 * - quiet / muted：TTS 与主动搭话都停；
 * - 仅失焦：只暂停主动搭话，手动朗读仍可用。
 */
export const PET_VOICE_SUPPRESS_REASONS = ['quiet', 'muted', 'unfocused'] as const;
export type PetVoiceSuppressReason = (typeof PET_VOICE_SUPPRESS_REASONS)[number];

export interface PetChatVoiceGateInput {
  /** 全局安静/勿扰/睡眠门控 */
  quiet: boolean;
  /** 窗口级静音（写入窗口状态 v2） */
  muted: boolean;
  /** 窗口失焦超过阈值且无输入 */
  unfocused: boolean;
}

export interface PetChatVoiceGate {
  ttsAllowed: boolean;
  proactiveAllowed: boolean;
  suppressedBy: PetVoiceSuppressReason | null;
}

export function resolvePetChatVoiceGate(input: PetChatVoiceGateInput): PetChatVoiceGate {
  if (input.quiet) {
    return { ttsAllowed: false, proactiveAllowed: false, suppressedBy: 'quiet' };
  }
  if (input.muted) {
    return { ttsAllowed: false, proactiveAllowed: false, suppressedBy: 'muted' };
  }
  if (input.unfocused) {
    return { ttsAllowed: true, proactiveAllowed: false, suppressedBy: 'unfocused' };
  }
  return { ttsAllowed: true, proactiveAllowed: true, suppressedBy: null };
}
