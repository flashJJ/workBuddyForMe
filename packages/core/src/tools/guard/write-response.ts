import { parseStrictJsonObject } from '@wbfm/shared/schemas';

/**
 * v7.10 Task 0（TR-0.8 / R1-1 §1.6）：desktop 写响应归类。
 * 只做纯归类，不发起请求、不重试；无法证明“未执行”的响应一律保守归为 outcome_unknown。
 */

export type WriteDispatchOutcome = 'succeeded' | 'failed' | 'outcome_unknown';
export type WriteDispatchPhase = 'pre_execution' | 'post_dispatch' | null;

export interface WriteDispatchClassification {
  outcome: WriteDispatchOutcome;
  phase: WriteDispatchPhase;
  errorCode: string | null;
  reasonCode: string;
}

export interface ClassifyWriteResponseInput {
  /** 无 HTTP 响应（连接中断/超时/请求已发出无响应）时省略 */
  status?: number;
  /** 原始响应体文本；非字符串按不可解析处理 */
  bodyText?: string;
  /** 仅当可证明请求未建立（ECONNREFUSED）时置 true → 按 failed(pre_execution) */
  connectionRefused?: boolean;
}

const SAFE_CODE_RE = /^[A-Za-z0-9_.-]{1,80}$/;

function safeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return SAFE_CODE_RE.test(trimmed) ? trimmed : null;
}

function unknownResult(
  reasonCode: string,
  phase: WriteDispatchPhase = null,
  errorCode: string | null = null,
): WriteDispatchClassification {
  return { outcome: 'outcome_unknown', phase, errorCode, reasonCode };
}

function parseEnvelope(
  bodyText: string | undefined,
): { ok: true; value: Record<string, unknown> } | { ok: false } {
  if (typeof bodyText !== 'string' || bodyText.length === 0) return { ok: false };
  const parsed = parseStrictJsonObject(bodyText);
  if (!parsed.ok) return { ok: false };
  return { ok: true, value: parsed.value };
}

/**
 * 按 R1 §1.6 映射表归类 desktop 写响应：
 * - 200 且严格 {ok:true,...} → succeeded；
 * - 4xx/5xx 且 {ok:false, phase:'pre_execution', errorCode} → failed；
 * - 200/4xx/5xx 且 {ok:false, phase:'post_dispatch', errorCode} → outcome_unknown(post_dispatch)；
 * - 200 非 ok:true、无 phase、JSON 非法、HTTP 其他状态、连接中断/超时 → outcome_unknown；
 * - 仅连接拒绝（可证明请求未建立）→ failed(pre_execution)。
 */
export function classifyWriteResponse(
  input: ClassifyWriteResponseInput,
): WriteDispatchClassification {
  const status = input.status;

  if (status === undefined || !Number.isFinite(status)) {
    if (input.connectionRefused === true) {
      return {
        outcome: 'failed',
        phase: 'pre_execution',
        errorCode: null,
        reasonCode: 'WRITE_CONNECTION_REFUSED',
      };
    }
    return unknownResult('TRANSPORT_OUTCOME_UNKNOWN');
  }

  const parsed = parseEnvelope(input.bodyText);

  // HTTP 200：只有严格 ok:true 才算成功；其余一律无法证明未执行
  if (status === 200) {
    if (!parsed.ok) return unknownResult('INVALID_SUCCESS_RESPONSE');
    if (parsed.value.ok === true) {
      return {
        outcome: 'succeeded',
        phase: null,
        errorCode: null,
        reasonCode: 'WRITE_SUCCEEDED',
      };
    }
    const errorCode = safeCode(parsed.value.errorCode);
    if (parsed.value.phase === 'post_dispatch') {
      return unknownResult(
        errorCode ?? 'WRITE_POST_DISPATCH_FAILED',
        'post_dispatch',
        errorCode,
      );
    }
    return unknownResult('WRITE_OUTCOME_UNKNOWN', null, errorCode);
  }

  // 非 200：解析失败/缺失 phase/非 ok:false 信封均不能证明未执行
  if (!parsed.ok) return unknownResult('UNPARSEABLE_ERROR_RESPONSE');
  const errorCode = safeCode(parsed.value.errorCode);
  if (parsed.value.ok === false && parsed.value.phase === 'pre_execution' && errorCode) {
    const reasonCode = safeCode(parsed.value.reasonCode) ?? errorCode;
    return { outcome: 'failed', phase: 'pre_execution', errorCode, reasonCode };
  }
  if (parsed.value.ok === false && parsed.value.phase === 'post_dispatch' && errorCode) {
    const reasonCode = safeCode(parsed.value.reasonCode) ?? errorCode;
    return {
      outcome: 'outcome_unknown',
      phase: 'post_dispatch',
      errorCode,
      reasonCode,
    };
  }
  return unknownResult('WRITE_OUTCOME_UNKNOWN', null, errorCode);
}

/** 仅 succeeded 代表写已确认完成；其余一律禁止自动重试 */
export function isWriteConfirmedSucceeded(
  classification: WriteDispatchClassification,
): boolean {
  return classification.outcome === 'succeeded';
}
