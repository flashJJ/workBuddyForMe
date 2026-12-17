/**
 * v6.4 M0：语音出口仲裁契约（跨窗口音频/麦克风单出口）。
 *
 * 通道只传递「谁有权出声」，不传音频本身；音频仍走各窗口自己的 SSE/播放队列。
 * schema 为 IPC 不可信边界，统一 .strict()。
 */
import { z } from 'zod';

export const VOICE_CLAIM_CHANNEL = 'voice:claim';
export const VOICE_RELEASE_CHANNEL = 'voice:release';
export const VOICE_OWNER_CHANNEL = 'voice:owner';
/** v6.4 M2：读写当前 owner（挂载对齐，不抢占） */
export const VOICE_STATE_CHANNEL = 'voice:state';

export const VOICE_WINDOW_ROLES = ['main', 'pet-chat', 'stage'] as const;
export type VoiceWindowRole = (typeof VOICE_WINDOW_ROLES)[number];

export const VOICE_CLAIM_REASONS = ['send', 'asr'] as const;
export type VoiceClaimReason = (typeof VOICE_CLAIM_REASONS)[number];

export const VOICE_OWNER_STATES = ['granted', 'revoked', 'released'] as const;
export type VoiceOwnerState = (typeof VOICE_OWNER_STATES)[number];

export const voiceClaimRequestSchema = z
  .object({
    requestId: z.string().trim().min(1).max(64),
    reason: z.enum(VOICE_CLAIM_REASONS),
  })
  .strict();
export type VoiceClaimRequest = z.infer<typeof voiceClaimRequestSchema>;

export const voiceReleaseRequestSchema = z
  .object({
    requestId: z.string().trim().min(1).max(64),
    /** v7.71 U6-1：携带已知 owner epoch；旧页面迟到的 release 不得释放新所有者的租约 */
    epoch: z.number().int().nonnegative().optional(),
  })
  .strict();
export type VoiceReleaseRequest = z.infer<typeof voiceReleaseRequestSchema>;

export const voiceClaimResultSchema = z
  .object({
    granted: z.boolean(),
    ownerId: z.enum(VOICE_WINDOW_ROLES),
    epoch: z.number().int().nonnegative(),
  })
  .strict();
export type VoiceClaimResult = z.infer<typeof voiceClaimResultSchema>;

export const voiceOwnerEventSchema = z
  .object({
    ownerId: z.enum(VOICE_WINDOW_ROLES),
    epoch: z.number().int().nonnegative(),
    state: z.enum(VOICE_OWNER_STATES),
  })
  .strict();
export type VoiceOwnerEvent = z.infer<typeof voiceOwnerEventSchema>;

/** 当前出口快照（voice:state 返回；不触发 owner 变更） */
export const voiceOwnerSnapshotSchema = z
  .object({
    ownerId: z.enum(VOICE_WINDOW_ROLES),
    epoch: z.number().int().nonnegative(),
  })
  .strict();
export type VoiceOwnerSnapshot = z.infer<typeof voiceOwnerSnapshotSchema>;

/** preload 暴露的 window.wbfm.voice（实现见 v6.4 M2） */
export interface WbfmVoiceBridge {
  /** 请求成为语音出口；活跃操作总是授予，旧 owner 收到 revoked */
  claim(request: VoiceClaimRequest): Promise<VoiceClaimResult>;
  /** 主动释放；仅当前 owner 有效 */
  release(request: VoiceReleaseRequest): Promise<void>;
  /** 当前 owner 快照（挂载对齐） */
  getState(): Promise<VoiceOwnerSnapshot>;
  /** 订阅 owner 变更（granted/revoked/released） */
  onOwner(cb: (event: VoiceOwnerEvent) => void): () => void;
}
