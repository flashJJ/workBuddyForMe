/** AttemptGrant 状态迁移与签发结算 helper（外迁守 300 行门禁） */
import { ALLOWED_TRANSITIONS, cloneGrant } from './grant-helpers';
import {
  ATTEMPT_GRANT_REASON_CODES,
  ROUTE_TICKET_TTL_MS,
  type AttemptGrant,
  type AttemptGrantErrorCode,
  type AttemptGrantTransitionResult,
  type IssueTicketParams,
  type RouteTicketIssueInput,
} from './types';

export function notFoundTransition(): AttemptGrantTransitionResult {
  return { ok: false, state: null, grant: null, errorCode: 'grant_not_found' };
}

export function illegalTransition(grant: AttemptGrant): AttemptGrantTransitionResult {
  return {
    ok: false,
    state: grant.state,
    grant: cloneGrant(grant),
    errorCode: 'illegal_transition',
  };
}

export function rejectTransition(
  grant: AttemptGrant,
  errorCode: AttemptGrantErrorCode,
): AttemptGrantTransitionResult {
  return { ok: false, state: grant.state, grant: cloneGrant(grant), errorCode };
}

/** 校验迁移表后推进状态并返回克隆快照 */
export function applyTransitionResult(
  grant: AttemptGrant,
  next: AttemptGrant['state'],
  reasonCode?: string,
): AttemptGrantTransitionResult {
  if (!ALLOWED_TRANSITIONS[grant.state].includes(next)) return illegalTransition(grant);
  grant.state = next;
  if (reasonCode !== undefined) grant.reasonCode = reasonCode;
  return { ok: true, state: grant.state, grant: cloneGrant(grant) };
}

function settleIssueTransition(
  grant: AttemptGrant,
  next: 'cancelled' | 'failed',
  errorCode: AttemptGrantErrorCode,
  reasonCode: string,
): AttemptGrantTransitionResult {
  if (!ALLOWED_TRANSITIONS[grant.state].includes(next)) return illegalTransition(grant);
  grant.state = next;
  grant.reasonCode = reasonCode;
  return {
    ok: false,
    state: grant.state,
    grant: cloneGrant(grant),
    errorCode,
    reasonCode,
  };
}

function failIssueTransition(
  grant: AttemptGrant,
  reasonCode: string,
): AttemptGrantTransitionResult {
  return settleIssueTransition(grant, 'failed', 'issue_failed', reasonCode);
}

/**
 * commit_started → ticket_issued | cancelled | failed（同步原子签发守卫）。
 * 顺序：先检查 stop/撤销/急停/旧 run 清理信号（命中→cancelled，优先）；
 * 再校验 TTL、argsHash==bodyHash、targetId 一致与签发成功，任一失败→failed。
 */
export function runIssueTicket(
  grant: AttemptGrant,
  params: IssueTicketParams,
  now: number,
): AttemptGrantTransitionResult {
  // 1) 停止类优先：即使同时 TTL 到期/参数失败也记 cancelled
  if (params.stopSignal) {
    const reason =
      typeof params.stopSignal === 'string' && params.stopSignal.length > 0
        ? params.stopSignal
        : ATTEMPT_GRANT_REASON_CODES.stopSignal;
    return settleIssueTransition(grant, 'cancelled', 'issue_stopped', reason);
  }
  // 2) 非停止类校验失败 → failed
  if (now >= grant.expiresAt) {
    return failIssueTransition(grant, ATTEMPT_GRANT_REASON_CODES.grantExpired);
  }
  if (params.bodyHash !== grant.argsHash) {
    return failIssueTransition(grant, ATTEMPT_GRANT_REASON_CODES.argsHashMismatch);
  }
  if (params.targetId !== grant.targetId) {
    return failIssueTransition(grant, ATTEMPT_GRANT_REASON_CODES.targetMismatch);
  }
  // 3) 签发 RouteTicket（异常/绑定不一致按 failed 收敛）
  let ticketId: string;
  try {
    const ttlMs = params.ticketTtlMs ?? ROUTE_TICKET_TTL_MS;
    const ticketInput: RouteTicketIssueInput = {
      grantId: grant.grantId,
      runId: grant.runId,
      callId: grant.callId,
      attemptId: grant.attemptId,
      route: grant.route,
      bodyHash: params.bodyHash,
      targetId: params.targetId,
      observationGeneration: grant.observationGeneration,
      stopEpoch: grant.stopEpoch,
      runGeneration: grant.runGeneration,
      issuedAt: now,
      expiresAt: now + ttlMs,
    };
    const ticket = params.issuer.issue(ticketInput);
    if (
      !ticket ||
      typeof ticket.ticketId !== 'string' ||
      ticket.ticketId.length === 0 ||
      ticket.grantId !== grant.grantId ||
      ticket.route !== grant.route ||
      ticket.bodyHash !== params.bodyHash ||
      ticket.targetId !== grant.targetId
    ) {
      throw new Error('RouteTicket 签发结果与绑定不一致');
    }
    ticketId = ticket.ticketId;
  } catch {
    return failIssueTransition(grant, ATTEMPT_GRANT_REASON_CODES.ticketIssueFailed);
  }
  grant.state = 'ticket_issued';
  grant.ticketId = ticketId;
  delete grant.reasonCode;
  return { ok: true, state: grant.state, grant: cloneGrant(grant) };
}
