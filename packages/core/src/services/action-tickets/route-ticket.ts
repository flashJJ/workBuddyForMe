import { randomBytes } from 'node:crypto';
import { ActionTicketValidationError } from './errors';
import {
  cloneTicket,
  denyResult,
  inUseResult,
  isPromiseLike,
  requireField,
  requireInt,
} from './ticket-helpers';
import {
  LEASE_UNTIL_MS,
  ROUTE_TICKET_TTL_MS,
  type RedeemDeps,
  type RedeemInput,
  type RedeemRecheckResult,
  type RedeemResult,
  type RouteTicket,
  type RouteTicketIssueInput,
  type RouteTicketMutationResult,
  type TicketCancelRunResult,
  type TicketStoreOptions,
} from './types';

/**
 * RouteTicket 内存状态机（TicketStore）：唯一原子核销点。
 * 所有状态迁移同步 CAS，读写之间无 await；redeem 响应不回显 ticketId，不输出日志。
 */
export class TicketStore {
  private readonly tickets = new Map<string, RouteTicket>();
  private readonly inFlight = new Map<string, Promise<RedeemResult>>();
  private readonly now: () => number;
  private readonly generateTicketId: () => string;

  constructor(options: TicketStoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.generateTicketId =
      options.generateTicketId ?? (() => randomBytes(16).toString('base64url'));
  }

  /** 签发 issued 状态 RouteTicket；校验必填绑定字段与 expiresAt > issuedAt */
  issue(input: RouteTicketIssueInput): RouteTicket {
    const now = this.now();
    const grantId = requireField(input.grantId, 'grantId');
    const runId = requireField(input.runId, 'runId');
    const callId = requireField(input.callId, 'callId');
    const attemptId = requireField(input.attemptId, 'attemptId');
    const route = requireField(input.route, 'route');
    const bodyHash = requireField(input.bodyHash, 'bodyHash');
    const targetId = requireField(input.targetId, 'targetId');
    const observationGeneration = requireInt(input.observationGeneration, 'observationGeneration');
    const stopEpoch = requireInt(input.stopEpoch, 'stopEpoch');
    const runGeneration = requireInt(input.runGeneration, 'runGeneration');

    const issuedAt = input.issuedAt ?? now;
    const expiresAt = input.expiresAt ?? issuedAt + (input.ttlMs ?? ROUTE_TICKET_TTL_MS);
    if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt <= issuedAt) {
      throw new ActionTicketValidationError('invalid_ticket_input', 'expiresAt 必须大于 issuedAt');
    }
    const ticketId = requireField(input.ticketId ?? this.generateTicketId(), 'ticketId');
    if (this.tickets.has(ticketId)) {
      throw new ActionTicketValidationError('duplicate_ticket_id', `ticketId 已存在: ${ticketId}`);
    }
    const ticket: RouteTicket = {
      ticketId,
      grantId,
      runId,
      callId,
      attemptId,
      route,
      bodyHash,
      targetId,
      observationGeneration,
      stopEpoch,
      runGeneration,
      issuedAt,
      expiresAt,
      state: 'issued',
    };
    this.tickets.set(ticketId, ticket);
    return cloneTicket(ticket);
  }

  get(ticketId: string): RouteTicket | undefined {
    const ticket = this.tickets.get(ticketId);
    return ticket ? cloneTicket(ticket) : undefined;
  }

  /** issued → cancelled（停止/撤销/旧 run 清理）；不外部取消 redeeming */
  cancel(
    ticketId: string,
    reasonCode: string = 'TICKET_CANCELLED',
  ): RouteTicketMutationResult {
    const ticket = this.tickets.get(ticketId);
    if (!ticket) return { ok: false, changed: false, ticket: null, errorCode: 'ticket_not_found' };
    if (ticket.state === 'cancelled') {
      return { ok: true, changed: false, ticket: cloneTicket(ticket), reasonCode: ticket.reasonCode };
    }
    if (ticket.state !== 'issued') {
      return { ok: false, changed: false, ticket: cloneTicket(ticket), errorCode: 'illegal_transition' };
    }
    ticket.state = 'cancelled';
    ticket.reasonCode = reasonCode;
    return { ok: true, changed: true, ticket: cloneTicket(ticket), reasonCode };
  }

  /** run 停止/撤销：只取消匹配 runId(+runGeneration) 且仍为 issued 的票 */
  cancelRun(runId: string, runGeneration?: number): TicketCancelRunResult {
    const ticketIds: string[] = [];
    for (const ticket of this.tickets.values()) {
      if (ticket.runId !== runId) continue;
      if (runGeneration !== undefined && ticket.runGeneration !== runGeneration) continue;
      if (ticket.state !== 'issued') continue;
      ticket.state = 'cancelled';
      ticket.reasonCode = 'TICKET_CANCELLED';
      ticketIds.push(ticket.ticketId);
    }
    return { cancelled: ticketIds.length, ticketIds };
  }

  /** issued → expired（仅在达到 expiresAt 后允许；使用注入 now 或显式入参） */
  expire(ticketId: string, now?: number): RouteTicketMutationResult {
    const ticket = this.tickets.get(ticketId);
    if (!ticket) return { ok: false, changed: false, ticket: null, errorCode: 'ticket_not_found' };
    if (ticket.state === 'expired') {
      return { ok: true, changed: false, ticket: cloneTicket(ticket), reasonCode: 'TICKET_EXPIRED' };
    }
    if (ticket.state !== 'issued') {
      return { ok: false, changed: false, ticket: cloneTicket(ticket), errorCode: 'illegal_transition' };
    }
    const at = now ?? this.now();
    if (at < ticket.expiresAt) {
      return { ok: false, changed: false, ticket: cloneTicket(ticket), errorCode: 'ticket_not_expired' };
    }
    ticket.state = 'expired';
    ticket.reasonCode = 'TICKET_EXPIRED';
    return { ok: true, changed: true, ticket: cloneTicket(ticket), reasonCode: 'TICKET_EXPIRED' };
  }

  /** redeemed/denied（及 redeeming 崩溃恢复）→ outcome_unknown（审计终态，不可回退） */
  markOutcomeUnknown(ticketId: string): RouteTicketMutationResult {
    const ticket = this.tickets.get(ticketId);
    if (!ticket) return { ok: false, changed: false, ticket: null, errorCode: 'ticket_not_found' };
    if (ticket.state === 'outcome_unknown') {
      return {
        ok: true,
        changed: false,
        ticket: cloneTicket(ticket),
        reasonCode: 'TICKET_OUTCOME_UNKNOWN',
      };
    }
    const allowed: readonly RouteTicket['state'][] = ['redeeming', 'redeemed', 'denied'];
    if (!allowed.includes(ticket.state)) {
      return { ok: false, changed: false, ticket: cloneTicket(ticket), errorCode: 'illegal_transition' };
    }
    ticket.state = 'outcome_unknown';
    return {
      ok: true,
      changed: true,
      ticket: cloneTicket(ticket),
      reasonCode: 'TICKET_OUTCOME_UNKNOWN',
    };
  }

  /**
   * 唯一原子核销入口。同步 CAS issued → redeeming 后做绑定校验；
   * 预终态 cancelled/expired 恒返回 403 ticket_denied（不写状态、不归 409、不调用 recheck）；
   * redeeming 并发与已有结论重复恒返回 409 ticket_in_use，绝不返回 allow。
   */
  redeem(input: RedeemInput, deps?: RedeemDeps): Promise<RedeemResult> {
    const ticket = this.tickets.get(input.ticketId);
    if (!ticket) return Promise.resolve({ status: 404, errorCode: 'ticket_not_found' });

    // 在进入 redeeming 前先按唯一规则分流（同步 CAS，无 await）
    if (ticket.state !== 'issued') return Promise.resolve(this.resultForNonIssued(ticket));

    ticket.state = 'redeeming';
    const now = input.now ?? this.now();
    const mismatch = this.bindingMismatch(ticket, input, now);
    if (mismatch !== null) {
      ticket.state = 'denied';
      ticket.reasonCode = mismatch;
      return Promise.resolve(denyResult(mismatch));
    }

    const recheck = deps?.recheck ?? input.recheck;
    if (!recheck) return Promise.resolve(this.completeRedeem(ticket, { ok: true }, input));

    let outcome: RedeemRecheckResult | Promise<RedeemRecheckResult>;
    try {
      outcome = recheck(Object.freeze(cloneTicket(ticket)));
    } catch {
      ticket.state = 'denied';
      ticket.reasonCode = 'RECHECK_FAILED';
      return Promise.resolve(denyResult('RECHECK_FAILED'));
    }
    if (!isPromiseLike<RedeemRecheckResult>(outcome)) {
      return Promise.resolve(this.completeRedeem(ticket, outcome, input));
    }
    const pendingPromise = outcome;
    const pending = (async (): Promise<RedeemResult> => {
      try {
        const resolved = await pendingPromise;
        return this.completeRedeem(ticket, resolved, input);
      } catch {
        return this.rejectException(ticket);
      } finally {
        this.inFlight.delete(ticket.ticketId);
      }
    })();
    this.inFlight.set(ticket.ticketId, pending);
    return pending;
  }

  private resultForNonIssued(ticket: RouteTicket): RedeemResult {
    switch (ticket.state) {
      case 'cancelled':
        return denyResult('TICKET_CANCELLED');
      case 'expired':
        return denyResult('TICKET_EXPIRED');
      case 'redeeming':
        return inUseResult('TICKET_IN_USE');
      case 'redeemed':
        return inUseResult('TICKET_ALREADY_REDEEMED');
      case 'denied':
        return inUseResult('TICKET_ALREADY_DENIED');
      case 'outcome_unknown':
        return inUseResult('TICKET_OUTCOME_UNKNOWN');
      default:
        return denyResult('TICKET_CANCELLED');
    }
  }

  private bindingMismatch(ticket: RouteTicket, input: RedeemInput, now: number): string | null {
    if (input.route !== ticket.route) return 'ROUTE_MISMATCH';
    if (input.bodyHash !== ticket.bodyHash) return 'BODY_HASH_MISMATCH';
    if (input.targetId !== undefined && input.targetId !== ticket.targetId) return 'TARGET_STALE';
    if (
      input.observationGeneration !== undefined &&
      input.observationGeneration !== ticket.observationGeneration
    ) {
      return 'GENERATION_MISMATCH';
    }
    if (input.runGeneration !== undefined && input.runGeneration !== ticket.runGeneration) {
      return 'GENERATION_MISMATCH';
    }
    if (input.stopEpoch !== undefined && input.stopEpoch !== ticket.stopEpoch) {
      return 'STOP_EPOCH_CHANGED';
    }
    if (now >= ticket.expiresAt) return 'TICKET_EXPIRED';
    return null;
  }

  private completeRedeem(
    ticket: RouteTicket,
    outcome: RedeemRecheckResult,
    input: RedeemInput,
  ): RedeemResult {
    // recheck 等待期间票被改为 outcome_unknown 等：不得回退/覆盖，绝不 allow
    if (ticket.state !== 'redeeming') return this.resultForNonIssued(ticket);
    const now = input.now ?? this.now();
    if (now >= ticket.expiresAt) {
      ticket.state = 'denied';
      ticket.reasonCode = 'TICKET_EXPIRED';
      return denyResult('TICKET_EXPIRED');
    }
    if (outcome && typeof outcome === 'object' && (outcome as { ok?: unknown }).ok === true) {
      const leaseUntil = now + LEASE_UNTIL_MS;
      ticket.state = 'redeemed';
      ticket.leaseUntil = leaseUntil;
      return { status: 200, decision: 'allow', leaseUntil };
    }
    let reasonCode = 'RECHECK_FAILED';
    if (outcome && typeof outcome === 'object' && (outcome as { ok?: unknown }).ok === false) {
      const candidate = (outcome as { reasonCode?: unknown }).reasonCode;
      if (typeof candidate === 'string' && candidate.length > 0) reasonCode = candidate;
    }
    ticket.state = 'denied';
    ticket.reasonCode = reasonCode;
    return denyResult(reasonCode);
  }

  private rejectException(ticket: RouteTicket): RedeemResult {
    if (ticket.state !== 'redeeming') return this.resultForNonIssued(ticket);
    ticket.state = 'denied';
    ticket.reasonCode = 'RECHECK_FAILED';
    return denyResult('RECHECK_FAILED');
  }
}
