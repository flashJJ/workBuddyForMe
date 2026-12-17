import { describe, expect, it } from 'vitest';
import { petPerformanceReceiptSchema, type PetPerformanceReceipt } from '@wbfm/shared/schemas';
import { normalizeDirectiveReceipt } from './receipt';

function rejected(overrides: Partial<PetPerformanceReceipt> = {}): PetPerformanceReceipt {
  return {
    requestId: 'a1', status: 'rejected', ok: false, startedAt: 1, finishedAt: 2,
    reason: 'unknown_capability', ...overrides,
  };
}

describe('normalizeDirectiveReceipt', () => {
  it('截断超长 detail，保留 wire requestId 并通过 schema', () => {
    const receipt = normalizeDirectiveReceipt(rejected({ detail: 'x'.repeat(638) }));
    expect(receipt.requestId).toBe('a1');
    expect(receipt.detail).toHaveLength(200);
    expect(petPerformanceReceiptSchema.safeParse(receipt).success).toBe(true);
  });

  it('时钟回拨时保留 completed，并把结束时间校正到不早于开始', () => {
    const receipt = normalizeDirectiveReceipt({
      requestId: 'a1', status: 'completed', ok: true, startedAt: 100, finishedAt: 90,
    });
    expect(receipt).toMatchObject({ requestId: 'a1', status: 'completed', finishedAt: 100 });
    expect(petPerformanceReceiptSchema.safeParse(receipt).success).toBe(true);
  });

  it('限制 missing/skipped 数量，异常回执也不拖垮 pending', () => {
    const missing = Array.from({ length: 20 }, (_, i) => ({
      kind: 'motion' as const, id: `m${i}`,
    }));
    const receipt = normalizeDirectiveReceipt(rejected({
      missing,
      skipped: { kinds: Array.from({ length: 20 }, (_, i) => `k${i}`), actors: [] },
    }));
    expect(receipt.missing).toHaveLength(16);
    expect(receipt.skipped?.kinds).toHaveLength(16);
    expect(petPerformanceReceiptSchema.safeParse(receipt).success).toBe(true);
  });

  it('completed 可携带截断后的降级步骤清单并通过 schema', () => {
    const degraded = Array.from({ length: 20 }, (_, i) => ({
      index: i, kind: 'motion', reason: 'unsupported_avatar' as const,
    }));
    const receipt = normalizeDirectiveReceipt({
      requestId: 'd1', status: 'completed', ok: true, startedAt: 1, finishedAt: 2, degraded,
    });
    expect(receipt.degraded).toHaveLength(16);
    expect(petPerformanceReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(petPerformanceReceiptSchema.safeParse({ ...receipt, status: 'completed', ok: false }).success)
      .toBe(false);
  });
});
