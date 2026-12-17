/**
 * v7.71 U1-3：上报前的最后一道回执边界。
 * 执行器 detail 来自场景/资产 ID，不能因超长或数组上限让主进程丢弃回执。
 */
import {
  petPerformanceReceiptSchema,
  type PetPerformanceReceipt,
} from '@wbfm/shared/schemas';

export function normalizeDirectiveReceipt(receipt: PetPerformanceReceipt): PetPerformanceReceipt {
  const candidate = {
    ...receipt,
    // 执行期间系统时钟可能回拨；完成顺序不能因此违反 finishedAt >= startedAt。
    finishedAt: Math.max(receipt.finishedAt, receipt.startedAt),
    ...(receipt.detail !== undefined ? { detail: receipt.detail.slice(0, 200) } : {}),
    ...(receipt.missing ? { missing: receipt.missing.slice(0, 16) } : {}),
    ...(receipt.degraded ? { degraded: receipt.degraded.slice(0, 16) } : {}),
    ...(receipt.skipped ? {
      skipped: {
        kinds: receipt.skipped.kinds.slice(0, 16),
        actors: receipt.skipped.actors.slice(0, 16),
      },
    } : {}),
  };
  const parsed = petPerformanceReceiptSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  // 理论上 requestId/时间/状态在调用处已合法；若仍失败，发送一个必定可解析的
  // 同 ID 失败回执，避免 pending 因 schema 严格校验而拖到超时。
  const rawRequestId = receipt.requestId.trim();
  return {
    // 保留 wire ID 才能让主进程结束对应 pending；仅当它本身非法时才回落。
    requestId: rawRequestId.length > 0 && rawRequestId.length <= 64 ? rawRequestId : 'unknown',
    status: 'rejected',
    ok: false,
    startedAt: receipt.startedAt,
    finishedAt: Math.max(receipt.finishedAt, receipt.startedAt),
    reason: 'unsupported_avatar',
    detail: '执行回执无法通过校验',
  };
}
