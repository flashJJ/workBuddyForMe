import type { VoiceWindowRole } from '@wbfm/shared/pet';

/**
 * v6.4 M2：ownerId 等于本窗角色即 owner。
 * 纯浏览器没有桥时只有单窗，视为 owner，保持 TTS 可用。
 */
export function resolveVoiceOwner(
  role: VoiceWindowRole,
  ownerId: VoiceWindowRole,
  hasBridge: boolean,
): boolean {
  return hasBridge ? ownerId === role : true;
}
