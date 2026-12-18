/**
 * v7.10 Task 0：可信 ActionContext 骨架与工厂（spec §0.2 / §0.3 / TR-0.2）。
 *
 * 约束：
 * - ActionContext 只能由 core 服务端策略/授权域在观察与审批过程中构造，模型/普通 HTTP/flow/subagent 不得直接构造；
 * - ActionContext 绝不包含 ticketId：RouteTicket 在 AttemptGrant `commit_started` 后单独签发，
 *   只经 core→desktop 的 `x-wbfm-action-ticket` 头部传递，唯一明文请求体是 desktop main→core 的内部 redeem JSON body；
 * - 本文件保持独立，不依赖 shared 中并行开发的新模块；待后续切片接入统一规范化与 AttemptGrant/RouteTicket 链。
 */

/** 目标提供方身份（HWND/PID/UIA path 或 runId/frame/elementRef/pageGeneration）；骨架阶段为只读记录，具体 provider 结构由后续切片补充 */
export type ActionProviderIdentity = Readonly<Record<string, unknown>>;

/** 审批主体与范围（审批人/范围/TTL 等）；full_access 模式 allow 跳过 HITL 时为 null */
export type ActionApproval = Readonly<Record<string, unknown>>;

export interface ActionContext {
  readonly runId: string;
  /** 父任务运行 id（subagent 委托场景）；无父 run 时为 null */
  readonly parentRunId: string | null;
  readonly callId: string;
  readonly attemptId: string;
  readonly grantId: string;
  readonly toolName: string;
  /** 调用入口来源（例如 task_loop/chat/flow/subagent/debug） */
  readonly source: string;
  /** 执行后端/工具服务标识（例如 builtin/computer/mcp:<server>） */
  readonly server: string;
  /** core 单源规范化后的参数对象（只读视图） */
  readonly args: Readonly<Record<string, unknown>>;
  /** 规范化 args 的哈希（后续要求 argsHash == bodyHash = sha256(canonicalJson(normalized))） */
  readonly argsHash: string;
  readonly targetId: string;
  readonly observationGeneration: number;
  readonly providerIdentity: ActionProviderIdentity;
  readonly action: string;
  readonly mode: string;
  readonly risk: string;
  /** 目标 Origin（隔离浏览器 origin 或窗口/应用来源标识） */
  readonly origin: string;
  readonly pathRoots: readonly string[];
  readonly policyVersion: string;
  readonly policyHash: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly runGeneration: number;
  readonly stopEpoch: number;
  readonly approval: ActionApproval | null;
}

export interface CreateActionContextInput {
  runId: string;
  parentRunId?: string | null;
  callId: string;
  attemptId: string;
  grantId: string;
  toolName: string;
  source: string;
  server: string;
  args: unknown;
  argsHash: string;
  targetId: string;
  observationGeneration: number;
  providerIdentity: ActionProviderIdentity;
  action: string;
  mode: string;
  risk: string;
  origin: string;
  pathRoots: readonly string[];
  policyVersion: string;
  policyHash: string;
  issuedAt: number;
  expiresAt: number;
  runGeneration: number;
  stopEpoch: number;
  approval: ActionApproval | null;
}

export type ActionContextErrorCode = 'ticketId_forbidden' | 'invalid_action_context';

export class ActionContextError extends Error {
  readonly code: ActionContextErrorCode;

  constructor(code: ActionContextErrorCode, message: string) {
    super(message);
    this.name = 'ActionContextError';
    this.code = code;
  }
}

export type ActionContextValidation =
  | { ok: true; context: ActionContext }
  | { ok: false; reason: string };

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(message: string): ActionContextError {
  return new ActionContextError('invalid_action_context', message);
}

function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalid(`ActionContext.${key} 必须是非空字符串`);
  }
  return value;
}

function requireSafeInt(record: Record<string, unknown>, key: string, min: number): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw invalid(`ActionContext.${key} 必须是 ≥${min} 的有限安全整数`);
  }
  return value;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw invalid(`ActionContext.${label} 必须是对象`);
  return value;
}

/** 校验并构造未冻结的 ActionContext 字面量；显式逐字段构建，保证不会复制 ticketId 等额外键 */
function parseActionContextFields(raw: unknown): ActionContext {
  if (!isRecord(raw)) throw invalid('ActionContext 必须是对象');
  if (hasOwn(raw, 'ticketId')) {
    throw new ActionContextError('ticketId_forbidden', 'ActionContext 禁止包含 ticketId 字段');
  }

  const runId = requireString(raw, 'runId');
  const parentRaw = raw.parentRunId;
  let parentRunId: string | null = null;
  if (parentRaw !== undefined && parentRaw !== null) {
    if (typeof parentRaw !== 'string' || parentRaw.trim().length === 0) {
      throw invalid('ActionContext.parentRunId 必须是非空字符串或 null');
    }
    parentRunId = parentRaw;
  }

  const callId = requireString(raw, 'callId');
  const attemptId = requireString(raw, 'attemptId');
  const grantId = requireString(raw, 'grantId');
  const toolName = requireString(raw, 'toolName');
  const source = requireString(raw, 'source');
  const server = requireString(raw, 'server');
  const args = Object.freeze({ ...requireRecord(raw.args, 'args') });
  const argsHash = requireString(raw, 'argsHash');
  const targetId = requireString(raw, 'targetId');
  const observationGeneration = requireSafeInt(raw, 'observationGeneration', 0);
  const providerIdentity = Object.freeze({ ...requireRecord(raw.providerIdentity, 'providerIdentity') });
  const action = requireString(raw, 'action');
  const mode = requireString(raw, 'mode');
  const risk = requireString(raw, 'risk');
  const origin = requireString(raw, 'origin');

  if (!Array.isArray(raw.pathRoots)) throw invalid('ActionContext.pathRoots 必须是字符串数组');
  const roots: string[] = [];
  for (const root of raw.pathRoots) {
    if (typeof root !== 'string' || root.trim().length === 0) {
      throw invalid('ActionContext.pathRoots 只能包含非空字符串');
    }
    roots.push(root);
  }
  const pathRoots = Object.freeze(roots);

  const policyVersion = requireString(raw, 'policyVersion');
  const policyHash = requireString(raw, 'policyHash');
  const issuedAt = requireSafeInt(raw, 'issuedAt', 0);
  const expiresAt = requireSafeInt(raw, 'expiresAt', 0);
  if (expiresAt <= issuedAt) throw invalid('ActionContext.expiresAt 必须晚于 issuedAt');
  const runGeneration = requireSafeInt(raw, 'runGeneration', 0);
  const stopEpoch = requireSafeInt(raw, 'stopEpoch', 0);

  let approval: ActionApproval | null;
  if (raw.approval === null) {
    approval = null;
  } else if (isRecord(raw.approval)) {
    approval = Object.freeze({ ...raw.approval });
  } else {
    throw invalid('ActionContext.approval 必须是对象或 null');
  }

  return {
    runId,
    parentRunId,
    callId,
    attemptId,
    grantId,
    toolName,
    source,
    server,
    args,
    argsHash,
    targetId,
    observationGeneration,
    providerIdentity,
    action,
    mode,
    risk,
    origin,
    pathRoots,
    policyVersion,
    policyHash,
    issuedAt,
    expiresAt,
    runGeneration,
    stopEpoch,
    approval,
  };
}

/**
 * 构造不可变 ActionContext。
 * - 输入对象含 own property `ticketId` 时抛 ActionContextError('ticketId_forbidden')；
 * - 必填字段类型/取值非法时抛 ActionContextError('invalid_action_context')；
 * - 返回顶层、args、providerIdentity、pathRoots 与 approval 均冻结的对象，且不含 ticketId 属性。
 */
export function createActionContext(input: CreateActionContextInput | Record<string, unknown>): ActionContext {
  if (isRecord(input) && hasOwn(input, 'ticketId')) {
    throw new ActionContextError('ticketId_forbidden', 'ActionContext 禁止包含 ticketId 字段');
  }
  return Object.freeze(parseActionContextFields(input));
}

/** 运行时校验未知值是否为有效 ActionContext（含拒绝 ticketId）；供 GuardedToolExecutor 失败关闭使用 */
export function validateActionContext(value: unknown): ActionContextValidation {
  try {
    const context = Object.freeze(parseActionContextFields(value));
    return { ok: true, context };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '无效的 ActionContext';
    return { ok: false, reason };
  }
}
