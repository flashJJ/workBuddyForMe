/**
 * v6.4 M2：voice:* IPC 注册。
 *
 * 角色由主进程按 event.sender 与窗口实例比对得出，渲染层不能自报。
 */
import {
  VOICE_CLAIM_CHANNEL,
  VOICE_RELEASE_CHANNEL,
  VOICE_STATE_CHANNEL,
  voiceClaimRequestSchema,
  voiceReleaseRequestSchema,
  type VoiceWindowRole,
} from '@wbfm/shared/pet';
import type { IpcMainLike } from '../pet-ipc';
import type { VoiceOutletBroker } from './voice-outlet-broker';

export interface VoiceOutletIpcDeps {
  broker: VoiceOutletBroker;
  resolveRole(sender: unknown): VoiceWindowRole | null;
}

export function registerVoiceOutletIpc(ipc: IpcMainLike, deps: VoiceOutletIpcDeps): void {
  ipc.handle(VOICE_CLAIM_CHANNEL, (event, raw) => {
    const role = deps.resolveRole(event.sender);
    const parsed = voiceClaimRequestSchema.safeParse(raw);
    if (!role || !parsed.success) {
      return { ...deps.broker.getState(), granted: false };
    }
    return deps.broker.claim(role);
  });
  ipc.handle(VOICE_RELEASE_CHANNEL, (event, raw) => {
    const role = deps.resolveRole(event.sender);
    const parsed = voiceReleaseRequestSchema.safeParse(raw);
    if (!role || !parsed.success) return;
    deps.broker.release(role, parsed.data.epoch);
  });
  ipc.handle(VOICE_STATE_CHANNEL, () => deps.broker.getState());
}
