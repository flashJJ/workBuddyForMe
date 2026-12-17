import { describe, expect, it } from 'vitest';
import {
  voiceClaimRequestSchema,
  voiceClaimResultSchema,
  voiceOwnerEventSchema,
  voiceOwnerSnapshotSchema,
  voiceReleaseRequestSchema,
} from './voice-outlet';

describe('v6.4 M0：语音出口契约', () => {
  it('claim/release 合法载荷通过', () => {
    expect(voiceClaimRequestSchema.safeParse({ requestId: 'req-1', reason: 'send' }).success).toBe(true);
    expect(voiceClaimRequestSchema.safeParse({ requestId: 'req-2', reason: 'asr' }).success).toBe(true);
    expect(voiceReleaseRequestSchema.safeParse({ requestId: 'req-3' }).success).toBe(true);
  });

  it('claim/release 拒绝未知 reason、空 requestId 与多余字段', () => {
    expect(voiceClaimRequestSchema.safeParse({ requestId: 'r', reason: 'focus' }).success).toBe(false);
    expect(voiceClaimRequestSchema.safeParse({ requestId: '', reason: 'send' }).success).toBe(false);
    expect(
      voiceClaimRequestSchema.safeParse({ requestId: 'r', reason: 'send', ownerId: 'main' }).success,
    ).toBe(false);
    expect(voiceReleaseRequestSchema.safeParse({ requestId: 'r', extra: true }).success).toBe(false);
    expect(voiceReleaseRequestSchema.safeParse({ requestId: 'r', epoch: 2 }).success).toBe(true);
    expect(voiceReleaseRequestSchema.safeParse({ requestId: 'r', epoch: -1 }).success).toBe(false);
  });

  it('claim 结果只允许 main / pet-chat / stage 与非负 epoch', () => {
    expect(
      voiceClaimResultSchema.safeParse({ granted: true, ownerId: 'pet-chat', epoch: 2 }).success,
    ).toBe(true);
    expect(
      voiceClaimResultSchema.safeParse({ granted: true, ownerId: 'stage', epoch: 3 }).success,
    ).toBe(true);
    expect(
      voiceClaimResultSchema.safeParse({ granted: false, ownerId: 'other', epoch: 0 }).success,
    ).toBe(false);
    expect(
      voiceClaimResultSchema.safeParse({ granted: true, ownerId: 'main', epoch: -1 }).success,
    ).toBe(false);
  });

  it('owner 事件只允许 granted / revoked / released', () => {
    expect(
      voiceOwnerEventSchema.safeParse({ ownerId: 'main', epoch: 0, state: 'granted' }).success,
    ).toBe(true);
    expect(
      voiceOwnerEventSchema.safeParse({ ownerId: 'pet-chat', epoch: 3, state: 'revoked' }).success,
    ).toBe(true);
    expect(
      voiceOwnerEventSchema.safeParse({ ownerId: 'stage', epoch: 4, state: 'granted' }).success,
    ).toBe(true);
    expect(
      voiceOwnerEventSchema.safeParse({ ownerId: 'main', epoch: 0, state: 'idle' }).success,
    ).toBe(false);
    expect(
      voiceOwnerEventSchema.safeParse({ ownerId: 'main', epoch: 0, state: 'granted', x: 1 }).success,
    ).toBe(false);
  });

  it('M2：owner 快照只含 ownerId 与非负 epoch', () => {
    expect(voiceOwnerSnapshotSchema.safeParse({ ownerId: 'main', epoch: 0 }).success).toBe(true);
    expect(voiceOwnerSnapshotSchema.safeParse({ ownerId: 'pet-chat', epoch: 9 }).success).toBe(true);
    expect(voiceOwnerSnapshotSchema.safeParse({ ownerId: 'stage', epoch: 10 }).success).toBe(true);
    expect(voiceOwnerSnapshotSchema.safeParse({ ownerId: 'other', epoch: 0 }).success).toBe(false);
    expect(voiceOwnerSnapshotSchema.safeParse({ ownerId: 'main', epoch: 0, x: 1 }).success).toBe(false);
  });
});
