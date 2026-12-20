/**
 * v7.71 U5-2：v7.10 可信执行结果 → U5-1 状态机事件计划（P1-5 显式映射表）。
 * 仅消费进程内真实 DesktopActionExecutionRecord/Verification 字段，
 * 不接受 JSON trusted:true、模型/提交或 renderer 输入；本模块不调用任何执行器/票据 API。
 */
import type {
  TaskPerformanceRecordView,
  TaskPerformanceVerificationView,
} from './types';

export type TaskPerformancePlanEvent =
  | { type: 'authorization'; decision: 'approved' | 'denied'; reason?: string }
  | {
      type: 'execution-receipt';
      status: 'completed' | 'failed' | 'cancelled' | 'outcome_unknown';
      reason?: string;
    }
  | { type: 'verification'; ok: boolean; readonly: true; reason?: string }
  | { type: 'expired'; reason?: string };

export type TaskPerformanceLifecyclePlan =
  | { kind: 'cancel'; reason: string }
  | { kind: 'events'; events: readonly TaskPerformancePlanEvent[] };

const SAFE_REASON = /^[A-Za-z0-9_.:-]{1,64}$/;

/** reason 只保留服务端固定 code/短标识，避免自由文案/敏感正文进入状态或 Intent。 */
export function safePerformanceReason(value: unknown, fallback: string): string {
  return typeof value === 'string' && SAFE_REASON.test(value) ? value : fallback;
}

const APPROVED: TaskPerformancePlanEvent = { type: 'authorization', decision: 'approved' };

function outcomeUnknown(reason: string): TaskPerformanceLifecyclePlan {
  return {
    kind: 'events',
    events: [APPROVED, { type: 'execution-receipt', status: 'outcome_unknown', reason }],
  };
}

function verificationMismatch(
  verification: TaskPerformanceVerificationView,
): TaskPerformanceLifecyclePlan {
  return {
    kind: 'events',
    events: [
      APPROVED,
      { type: 'execution-receipt', status: 'completed' },
      {
        type: 'verification',
        ok: false,
        readonly: true,
        reason: safePerformanceReason(verification.reasonCode, 'verification-mismatch'),
      },
    ],
  };
}

function mapNotDispatched(
  record: TaskPerformanceRecordView,
): TaskPerformanceLifecyclePlan {
  const guardReason = safePerformanceReason(
    record.guardErrorCode,
    record.outcome === 'unavailable' ? 'desktop-write-unavailable' : 'desktop-action-denied',
  );
  switch (record.outcome) {
    case 'cancelled':
      // 仅未发出副作用才允许 cancel → cancelled（由调用方以服务端取消来源记账）。
      return { kind: 'cancel', reason: 'execution-not-started' };
    case 'denied':
    case 'unavailable':
      return {
        kind: 'events',
        events: [{ type: 'authorization', decision: 'denied', reason: guardReason }],
      };
    case 'failed':
      return {
        kind: 'events',
        events: [
          APPROVED,
          { type: 'execution-receipt', status: 'failed', reason: guardReason },
        ],
      };
    case 'outcome_unknown':
      return outcomeUnknown('execution-outcome-unknown');
    case 'succeeded':
      // dispatched=false 与 succeeded 矛盾：不得写 completed，失败关闭为结果未知。
      return outcomeUnknown('missing-dispatch-evidence');
  }
}

/**
 * 映射表（P1-5）：
 * - dispatched=false：cancelled→取消（not-started）；denied/unavailable→denied；
 *   failed→failed；outcome_unknown/矛盾 succeeded→outcome-unknown；
 * - dispatched=true：仅 `succeeded + grantState=succeeded + verification.status=matched`
 *   才 completed；mismatch 保持 execution completed + verification failed + resolution failed；
 *   verification 缺失/timeout/unknown、dispatch 抛错、grantState 非 succeeded、矛盾结果一律
 *   outcome-unknown；永不写 cancelled/completed。
 */
export function mapDesktopLifecycleToPerformancePlan(input: {
  record: TaskPerformanceRecordView;
  verification: TaskPerformanceVerificationView | null;
}): TaskPerformanceLifecyclePlan {
  const { record, verification } = input;
  if (!record.dispatched) return mapNotDispatched(record);
  const status = verification?.status ?? null;
  if (record.outcome === 'succeeded') {
    if (!verification || status === null) return outcomeUnknown('verification-unavailable');
    if (status === 'timeout' || status === 'unknown') return outcomeUnknown(`verification-${status}`);
    if (status === 'mismatch') return verificationMismatch(verification);
    if (record.grantState !== 'succeeded') return outcomeUnknown('grant-state-not-succeeded');
    return {
      kind: 'events',
      events: [
        APPROVED,
        { type: 'execution-receipt', status: 'completed' },
        { type: 'verification', ok: true, readonly: true },
      ],
    };
  }
  if (record.outcome === 'failed') {
    if (verification?.status === 'mismatch') return verificationMismatch(verification);
    if (status === 'timeout' || status === 'unknown') return outcomeUnknown(`verification-${status}`);
    return {
      kind: 'events',
      events: [
        APPROVED,
        {
          type: 'execution-receipt',
          status: 'failed',
          reason: safePerformanceReason(record.guardErrorCode, 'execution-failed'),
        },
      ],
    };
  }
  if (record.outcome === 'outcome_unknown') return outcomeUnknown('execution-outcome-unknown');
  // dispatched=true 与 cancelled/denied/unavailable 矛盾：可能已发出副作用，绝不写未执行。
  return outcomeUnknown('dispatched-outcome-uncertain');
}
