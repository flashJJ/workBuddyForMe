import type { ActionRequest } from '@wbfm/shared/schemas';
import {
  ActionContextError,
  createActionContext,
  type ActionApproval,
  type ActionContext,
  type ActionProviderIdentity,
} from './action-context';

/**
 * v7.10 Task 2：仅服务端从可信 ActionRequest/授权记录/target registry 构造 ActionContext。
 * 模型/HTTP/flow/subagent 输入只提供查询条件与业务参数；这里显式挑字段，绝不复制 ticketId。
 */
export interface BuildServerActionContextInput {
  request: ActionRequest;
  /** 服务端生成的调用尝试与授权标识（AttemptGrant 关联） */
  attemptId: string;
  grantId: string;
  /** 服务端规范化的参数对象（必须与 request.action.argsHash 对应） */
  args: Readonly<Record<string, unknown>>;
  providerIdentity: ActionProviderIdentity;
  approval: ActionApproval | null;
  source: string;
  runGeneration: number;
  stopEpoch: number;
  issuedAt: number;
  expiresAt: number;
  pathRoots?: readonly string[];
  policyVersion?: string;
  policyHash?: string;
}

export function buildServerActionContext(input: BuildServerActionContextInput): ActionContext {
  const { request } = input;
  if (Object.prototype.hasOwnProperty.call(request, 'ticketId')) {
    throw new ActionContextError('ticketId_forbidden', 'ActionRequest 禁止包含 ticketId 字段');
  }
  if (request.runId.length === 0 || request.callId.length === 0) {
    throw new ActionContextError('invalid_action_context', 'ActionRequest 缺少 runId 或 callId');
  }
  const pathRoots = input.pathRoots ?? input.request.action.paths ?? [];
  return createActionContext({
    runId: request.runId,
    parentRunId: null,
    callId: request.callId,
    attemptId: input.attemptId,
    grantId: input.grantId,
    toolName: request.action.toolName,
    source: input.source,
    server: request.action.server,
    args: input.args,
    argsHash: request.action.argsHash,
    targetId: request.target.targetId,
    observationGeneration: request.target.generation,
    providerIdentity: input.providerIdentity,
    action: request.action.actionId,
    mode: request.action.mode,
    risk: request.action.risk,
    origin: request.action.origin ?? request.target.origin ?? 'desktop',
    pathRoots: [...pathRoots],
    policyVersion: input.policyVersion ?? request.policyVersion ?? 'v7.10-policy-1',
    policyHash: input.policyHash ?? request.policyHash ?? '',
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
    runGeneration: input.runGeneration,
    stopEpoch: input.stopEpoch,
    approval: input.approval,
  });
}
