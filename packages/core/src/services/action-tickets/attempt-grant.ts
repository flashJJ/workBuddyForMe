import { randomUUID } from 'node:crypto';
import { ActionTicketValidationError } from './errors';
import {
  ALLOWED_TRANSITIONS,
  attemptKey,
  cloneGrant,
  requireField,
  requireInt,
} from './grant-helpers';
import {
  applyTransitionResult,
  illegalTransition,
  notFoundTransition,
  rejectTransition,
  runIssueTicket,
} from './attempt-grant-transitions';
import {
  ATTEMPT_GRANT_REASON_CODES,
  ATTEMPT_GRANT_TTL_MS,
  type AttemptGrant,
  type AttemptGrantCleanupResult,
  type AttemptGrantInput,
  type AttemptGrantState,
  type AttemptGrantStoreOptions,
  type AttemptGrantTransitionResult,
  type IssueTicketParams,
} from './types';

/**
 * AttemptGrant 内存状态机（core 授权域内部对象，永不离开 core）。
 * 所有迁移均在单线程内同步完成，无 await 区间。
 */
export class AttemptGrantStore {
  private readonly grants = new Map<string, AttemptGrant>();
  /** attempt 消费标记（按 runId + runGeneration + attemptId 隔离，避免旧 run 清理误伤新代际） */
  private readonly consumedAttempts = new Map<string, string>();
  private readonly now: () => number;
  private readonly generateGrantId: () => string;

  constructor(options: AttemptGrantStoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.generateGrantId = options.generateGrantId ?? (() => randomUUID());
  }

  /** 创建 prepared 状态的 AttemptGrant */
  prepare(input: AttemptGrantInput): AttemptGrant {
    const now = this.now();
    const grantId = requireField(input.grantId ?? this.generateGrantId(), 'grantId');
    if (this.grants.has(grantId)) {
      throw new ActionTicketValidationError('duplicate_grant_id', `grantId 已存在: ${grantId}`);
    }
    const runId = requireField(input.runId, 'runId');
    const callId = requireField(input.callId, 'callId');
    const attemptId = requireField(input.attemptId, 'attemptId');
    const toolName = requireField(input.toolName, 'toolName');
    const route = requireField(input.route, 'route');
    const targetId = requireField(input.targetId, 'targetId');
    const policyHash = requireField(input.policyHash, 'policyHash');
    const argsHash = requireField(input.argsHash, 'argsHash');
    const observationGeneration = requireInt(input.observationGeneration, 'observationGeneration');
    const runGeneration = requireInt(input.runGeneration, 'runGeneration');
    const stopEpoch = requireInt(input.stopEpoch, 'stopEpoch');

    const issuedAt = input.issuedAt ?? now;
    const expiresAt = input.expiresAt ?? issuedAt + (input.ttlMs ?? ATTEMPT_GRANT_TTL_MS);
    if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt <= issuedAt) {
      throw new ActionTicketValidationError('invalid_grant_input', 'expiresAt 必须大于 issuedAt');
    }

    const grant: AttemptGrant = {
      grantId,
      runId,
      callId,
      attemptId,
      toolName,
      route,
      targetId,
      observationGeneration,
      policyHash,
      runGeneration,
      stopEpoch,
      argsHash,
      issuedAt,
      expiresAt,
      state: 'prepared',
      ...(input.parentRunId === undefined ? {} : { parentRunId: input.parentRunId }),
    };
    this.grants.set(grantId, grant);
    return cloneGrant(grant);
  }

  get(grantId: string): AttemptGrant | undefined {
    const grant = this.grants.get(grantId);
    return grant ? cloneGrant(grant) : undefined;
  }

  /** prepared → approved（策略/审批通过且 ActionContext 完整） */
  approve(grantId: string): AttemptGrantTransitionResult {
    return this.applyTransition(grantId, 'approved');
  }

  /** prepared/approved/commit_started/ticket_issued → cancelled（停止类） */
  cancel(
    grantId: string,
    reasonCode: string = ATTEMPT_GRANT_REASON_CODES.stopSignal,
  ): AttemptGrantTransitionResult {
    return this.applyTransition(grantId, 'cancelled', reasonCode);
  }

  /** prepared/approved/ticket_issued → expired（需达到 expiresAt，使用注入 now） */
  expire(grantId: string): AttemptGrantTransitionResult {
    const grant = this.grants.get(grantId);
    if (!grant) return notFoundTransition();
    if (!ALLOWED_TRANSITIONS[grant.state].includes('expired')) return illegalTransition(grant);
    if (this.now() < grant.expiresAt) return rejectTransition(grant, 'grant_not_expired');
    return this.applyTransition(grantId, 'expired', ATTEMPT_GRANT_REASON_CODES.grantExpired);
  }

  /** prepared/commit_started/ticket_issued → failed（非停止类校验/签发异常） */
  fail(grantId: string, reasonCode?: string): AttemptGrantTransitionResult {
    return this.applyTransition(grantId, 'failed', reasonCode);
  }

  /**
   * approved → commit_started（GuardedToolExecutor 同步 CAS 消费 attempt）。
   * 同一 attempt 只消费一次：重复提交/同代际跨 grant 复用 attemptId 均失败且不改状态。
   */
  commitStarted(grantId: string): AttemptGrantTransitionResult {
    const grant = this.grants.get(grantId);
    if (!grant) return notFoundTransition();
    const key = attemptKey(grant.runId, grant.runGeneration, grant.attemptId);
    if (this.consumedAttempts.has(key)) return rejectTransition(grant, 'attempt_already_consumed');
    if (!ALLOWED_TRANSITIONS[grant.state].includes('commit_started')) {
      return illegalTransition(grant);
    }
    grant.state = 'commit_started';
    this.consumedAttempts.set(key, grant.grantId);
    return { ok: true, state: grant.state, grant: cloneGrant(grant) };
  }

  /**
   * commit_started → ticket_issued | cancelled | failed（同步原子签发守卫）。
   * 顺序：先检查 stop/撤销/急停/旧 run 清理信号（命中→cancelled，优先）；
   * 再校验 TTL、argsHash==bodyHash、targetId 一致与签发成功，任一失败→failed。
   */
  issueTicket(grantId: string, params: IssueTicketParams): AttemptGrantTransitionResult {
    const grant = this.grants.get(grantId);
    if (!grant) return notFoundTransition();
    if (grant.state !== 'commit_started') return illegalTransition(grant);
    return runIssueTicket(grant, params, params.now ?? this.now());
  }

  /** ticket_issued → dispatched（提交点持久化成功后、fetch 之前） */
  markDispatched(grantId: string): AttemptGrantTransitionResult {
    return this.applyTransition(grantId, 'dispatched');
  }

  /** dispatched → succeeded */
  markSucceeded(grantId: string): AttemptGrantTransitionResult {
    return this.applyTransition(grantId, 'succeeded');
  }

  /** dispatched → failed（明确 pre_execution 未执行）；其他状态不适用 */
  markFailed(grantId: string, reasonCode?: string): AttemptGrantTransitionResult {
    const grant = this.grants.get(grantId);
    if (!grant) return notFoundTransition();
    if (grant.state !== 'dispatched') return illegalTransition(grant);
    return this.applyTransition(grantId, 'failed', reasonCode);
  }

  /** dispatched → outcome_unknown（可能已产生副作用/无法确认） */
  markOutcomeUnknown(grantId: string): AttemptGrantTransitionResult {
    return this.applyTransition(grantId, 'outcome_unknown');
  }

  /**
   * 旧 run 清理：只匹配自身 runId + runGeneration（未传 runGeneration 时匹配该 runId 全部代际）。
   * 仅取消允许 cancelled 的未提交状态；不误伤其他 runGeneration，不触碰已 dispatched/终态。
   */
  cleanupRun(runId: string, runGeneration?: number): AttemptGrantCleanupResult {
    const grantIds: string[] = [];
    for (const grant of this.grants.values()) {
      if (grant.runId !== runId) continue;
      if (runGeneration !== undefined && grant.runGeneration !== runGeneration) continue;
      if (!ALLOWED_TRANSITIONS[grant.state].includes('cancelled')) continue;
      grant.state = 'cancelled';
      grant.reasonCode = ATTEMPT_GRANT_REASON_CODES.runCleanup;
      grantIds.push(grant.grantId);
      const key = attemptKey(grant.runId, grant.runGeneration, grant.attemptId);
      if (this.consumedAttempts.get(key) === grant.grantId) this.consumedAttempts.delete(key);
    }
    return { cancelled: grantIds.length, grantIds };
  }

  private applyTransition(
    grantId: string,
    next: AttemptGrantState,
    reasonCode?: string,
  ): AttemptGrantTransitionResult {
    const grant = this.grants.get(grantId);
    return grant ? applyTransitionResult(grant, next, reasonCode) : notFoundTransition();
  }
}
