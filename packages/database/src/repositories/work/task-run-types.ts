import type {
  TaskStepKind,
  TaskStepStatus,
  TaskStepView,
} from '@wbfm/shared/schemas';
import type { Citation } from '@wbfm/shared/types';

/** task_steps 表行列镜像 */
export interface TaskStepRow {
  id: string;
  run_id: string;
  step_index: number;
  kind: string;
  tool_name: string | null;
  reason: string;
  args_json: string;
  result_json: string;
  screenshot_path: string;
  /** v1.4：action 步引用 JSON（''=无） */
  citations_json: string;
  status: string;
  error: string;
  duration_ms: number;
  created_at: string;
}

export interface TaskStepAddFields {
  id?: string;
  runId: string;
  stepIndex: number;
  kind: TaskStepKind;
  toolName?: string | null;
  reason?: string;
  argsJson?: string;
  screenshotPath?: string;
}

export interface TaskStepFinishFields {
  status: Exclude<TaskStepStatus, 'running'>;
  resultJson?: string;
  error?: string;
  durationMs?: number;
  /** 观察步截图附件 id（截图落盘在步完成后才可知） */
  screenshotPath?: string;
  /** v1.4：工具命中引用（落 citations_json；未传保留原值） */
  citations?: Citation[];
}

/** v7.10 Task 0（TR-0.5）：action 步提交点保留信封（不新增枚举/列，不存 ticket 明文/token/body） */
export const TASK_STEP_DISPATCH_SCHEMA = 'wbfm.dispatch.v1';
export const TASK_STEP_DISPATCH_STATE = 'dispatched';
/** 崩溃恢复时：已有 dispatched 标记的步骤按结果未知结束（可能已执行，不重放） */
export const TASK_STEP_OUTCOME_UNKNOWN_ERROR = 'ACTION_OUTCOME_UNKNOWN';
/** 崩溃恢复时：无 dispatched 标记的步骤按未提交失败结束（确定未发出 fetch） */
export const TASK_STEP_INTERRUPTED_BEFORE_DISPATCH_ERROR = 'INTERRUPTED_BEFORE_DISPATCH';

export interface TaskStepDispatchEnvelope {
  schema: typeof TASK_STEP_DISPATCH_SCHEMA;
  state: typeof TASK_STEP_DISPATCH_STATE;
  attemptId: string;
  route: string;
  /** sha256(ticketId) 前 8 位十六进制；禁止明文 ticketId */
  ticketHashPrefix: string;
  /** bodyHash 前 12 位十六进制 */
  bodyHashPrefix: string;
  runGeneration: number;
  stopEpoch: number;
  persistedAt: string;
}

const TICKET_HASH_PREFIX_RE = /^[0-9a-f]{8}$/;
const BODY_HASH_PREFIX_RE = /^[0-9a-f]{12}$/;

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function nonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 信封结构校验：类型/前缀正则不符一律视为无效（脏数据按未提交处理） */
export function isValidTaskStepDispatchEnvelope(value: unknown): value is TaskStepDispatchEnvelope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const env = value as Record<string, unknown>;
  return (
    env.schema === TASK_STEP_DISPATCH_SCHEMA &&
    env.state === TASK_STEP_DISPATCH_STATE &&
    boundedText(env.attemptId, 160) &&
    boundedText(env.route, 200) &&
    typeof env.ticketHashPrefix === 'string' &&
    TICKET_HASH_PREFIX_RE.test(env.ticketHashPrefix) &&
    typeof env.bodyHashPrefix === 'string' &&
    BODY_HASH_PREFIX_RE.test(env.bodyHashPrefix) &&
    nonNegativeSafeInt(env.runGeneration) &&
    nonNegativeSafeInt(env.stopEpoch) &&
    boundedText(env.persistedAt, 64)
  );
}

/** 解析 result_json 中的提交点信封；无标记/脏数据返回 null */
export function parseTaskStepDispatchEnvelope(
  resultJson: string,
): TaskStepDispatchEnvelope | null {
  if (!resultJson) return null;
  try {
    const parsed = JSON.parse(resultJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const envelope = (parsed as { wbfmDispatch?: unknown }).wbfmDispatch;
    return isValidTaskStepDispatchEnvelope(envelope) ? envelope : null;
  } catch {
    return null;
  }
}

/** 序列化提交点信封：只含截断哈希与标识，不写 ticket 明文/token/body */
export function serializeTaskStepDispatchEnvelope(
  envelope: TaskStepDispatchEnvelope,
): string {
  if (!isValidTaskStepDispatchEnvelope(envelope)) {
    throw new Error('invalid_task_step_dispatch_envelope');
  }
  return JSON.stringify({ wbfmDispatch: envelope });
}

/** 行→视图；citations_json 解析失败降级为无引用（防历史脏数据炸回放） */
export function mapTaskStep(row: TaskStepRow): TaskStepView {
  let citations: Citation[] | undefined;
  if (row.citations_json) {
    try {
      citations = JSON.parse(row.citations_json) as Citation[];
    } catch {
      citations = undefined;
    }
  }
  return {
    id: row.id,
    runId: row.run_id,
    stepIndex: row.step_index,
    kind: row.kind as TaskStepKind,
    toolName: row.tool_name,
    reason: row.reason,
    argsJson: row.args_json,
    resultJson: row.result_json,
    screenshotPath: row.screenshot_path,
    ...(citations ? { citations } : {}),
    status: row.status as TaskStepStatus,
    error: row.error,
    durationMs: row.duration_ms,
    createdAt: row.created_at,
  };
}
