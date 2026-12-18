import { createHash } from 'node:crypto';
import {
  serializeTaskStepDispatchEnvelope,
  TASK_STEP_DISPATCH_SCHEMA,
  TASK_STEP_DISPATCH_STATE,
  type TaskRunRepository,
  type TaskStepDispatchEnvelope,
} from '@wbfm/database';

/** v7.10 Task 0（TR-0.5）：提交点信封构造输入（仅 core 可信域提供，不来自模型/HTTP） */
export interface BuildDispatchEnvelopeInput {
  attemptId: string;
  route: string;
  /** 仅在内存/请求头使用；写入信封前只取 sha256 前 8 位，禁止落明文 */
  ticketId: string;
  /** canonical body 的 sha256（64 位十六进制） */
  bodyHash: string;
  runGeneration: number;
  stopEpoch: number;
  now?: Date;
}

/** 票标识脱敏：sha256 前 8 位十六进制，不可从信封还原明文 ticket */
export function ticketHashPrefix(ticketId: string): string {
  return createHash('sha256').update(ticketId).digest('hex').slice(0, 8);
}

/** 构造提交点保留信封，只含截断哈希与标识，不含 ticket 明文/token/body */
export function buildTaskStepDispatchEnvelope(
  input: BuildDispatchEnvelopeInput,
): TaskStepDispatchEnvelope {
  if (!input.ticketId) throw new Error('invalid_ticket_id');
  if (!/^[0-9a-f]{64}$/i.test(input.bodyHash)) throw new Error('invalid_body_hash');
  if (!input.attemptId || !input.route) throw new Error('invalid_dispatch_identity');
  if (
    !Number.isSafeInteger(input.runGeneration) ||
    input.runGeneration < 0 ||
    !Number.isSafeInteger(input.stopEpoch) ||
    input.stopEpoch < 0
  ) {
    throw new Error('invalid_dispatch_generation');
  }
  return {
    schema: TASK_STEP_DISPATCH_SCHEMA,
    state: TASK_STEP_DISPATCH_STATE,
    attemptId: input.attemptId,
    route: input.route,
    ticketHashPrefix: ticketHashPrefix(input.ticketId),
    bodyHashPrefix: input.bodyHash.slice(0, 12).toLowerCase(),
    runGeneration: input.runGeneration,
    stopEpoch: input.stopEpoch,
    persistedAt: (input.now ?? new Date()).toISOString(),
  };
}

export type PersistDispatchMarkerResult =
  | { ok: true; envelope: TaskStepDispatchEnvelope; resultJson: string }
  | { ok: false; errorCode: 'dispatch_marker_persist_failed'; message: string };

/**
 * v7.10 Task 0（TR-0.5）：同步持久化 action 步提交点信封。
 * 只有返回 ok:true 时才允许继续 fetch；false/异常时必须禁止 fetch
 * （调用方按 ticket_issued → failed 处理并作废已签发票，不重试、不复用）。
 */
export function persistTaskStepDispatchMarker(
  repo: Pick<TaskRunRepository, 'markStepDispatched'>,
  stepId: string,
  input: BuildDispatchEnvelopeInput,
): PersistDispatchMarkerResult {
  let envelope: TaskStepDispatchEnvelope;
  try {
    envelope = buildTaskStepDispatchEnvelope(input);
  } catch (error) {
    return {
      ok: false,
      errorCode: 'dispatch_marker_persist_failed',
      message: error instanceof Error ? error.message : 'invalid_envelope',
    };
  }
  try {
    const persisted = repo.markStepDispatched(stepId, envelope);
    if (!persisted) {
      return {
        ok: false,
        errorCode: 'dispatch_marker_persist_failed',
        message: 'dispatch_marker_not_persisted',
      };
    }
    return { ok: true, envelope, resultJson: serializeTaskStepDispatchEnvelope(envelope) };
  } catch (error) {
    return {
      ok: false,
      errorCode: 'dispatch_marker_persist_failed',
      message: error instanceof Error ? error.message : 'dispatch_marker_write_failed',
    };
  }
}
