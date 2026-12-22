import type { RouteTicket, RouteTicketIssueInput } from './route-ticket-types';

/** RouteTicket 默认 TTL（10s，常量冻结） */
export const ROUTE_TICKET_TTL_MS = 10_000;
/** redeem allow 后的执行租约（1000ms，常量冻结） */
export const LEASE_UNTIL_MS = 1_000;
/** AttemptGrant 默认 TTL（与票据 TTL 一致，调用方可显式覆写） */
export const ATTEMPT_GRANT_TTL_MS = 10_000;

// ============================== AttemptGrant ==============================

export const ATTEMPT_GRANT_STATES = [
  'prepared',
  'approved',
  'cancelled',
  'expired',
  'failed',
  'commit_started',
  'ticket_issued',
  'dispatched',
  'succeeded',
  'outcome_unknown',
] as const;

export type AttemptGrantState = (typeof ATTEMPT_GRANT_STATES)[number];

/** AttemptGrant 终态：不可回退、不可重试 */
export const ATTEMPT_GRANT_TERMINAL_STATES: readonly AttemptGrantState[] = [
  'cancelled',
  'expired',
  'failed',
  'succeeded',
  'outcome_unknown',
];

export const ATTEMPT_GRANT_ERROR_CODES = [
  'grant_not_found',
  'illegal_transition',
  'attempt_already_consumed',
  'grant_not_expired',
  'issue_stopped',
  'issue_failed',
] as const;

export type AttemptGrantErrorCode = (typeof ATTEMPT_GRANT_ERROR_CODES)[number];

export const ATTEMPT_GRANT_REASON_CODES = {
  stopSignal: 'STOP_SIGNAL',
  runCleanup: 'RUN_CLEANUP',
  grantExpired: 'GRANT_EXPIRED',
  argsHashMismatch: 'ARGS_HASH_MISMATCH',
  targetMismatch: 'TARGET_MISMATCH',
  ticketIssueFailed: 'TICKET_ISSUE_FAILED',
} as const;

export interface AttemptGrantInput {
  /** 不传则使用注入/默认 ID 生成器（默认 randomUUID） */
  grantId?: string;
  runId: string;
  parentRunId?: string;
  callId: string;
  attemptId: string;
  toolName: string;
  route: string;
  targetId: string;
  observationGeneration: number;
  policyHash: string;
  runGeneration: number;
  stopEpoch: number;
  argsHash: string;
  issuedAt?: number;
  /** 不传则 issuedAt + ttlMs（默认 ATTEMPT_GRANT_TTL_MS） */
  expiresAt?: number;
  ttlMs?: number;
}

export interface AttemptGrant {
  grantId: string;
  runId: string;
  parentRunId?: string;
  callId: string;
  attemptId: string;
  toolName: string;
  route: string;
  targetId: string;
  observationGeneration: number;
  policyHash: string;
  runGeneration: number;
  stopEpoch: number;
  argsHash: string;
  issuedAt: number;
  expiresAt: number;
  state: AttemptGrantState;
  /** 仅内部记录：绝不进入 ActionContext、模型、renderer、日志或响应体 */
  ticketId?: string;
  reasonCode?: string;
}

export interface AttemptGrantTransitionResult {
  /**
   * 迁移类 API：表示迁移合法并已执行；
   * issueTicket：仅成功签发（state === 'ticket_issued'）时为 true，守卫取消/失败为 false（状态仍会落到 cancelled/failed）。
   */
  ok: boolean;
  state: AttemptGrantState | null;
  grant: AttemptGrant | null;
  errorCode?: AttemptGrantErrorCode;
  reasonCode?: string;
}

/** 注入的 RouteTicket 签发者（通常为 TicketStore，按结构兼容避免循环依赖） */
export interface RouteTicketIssuer {
  issue(input: RouteTicketIssueInput): RouteTicket;
}

export interface IssueTicketParams {
  /** 必须等于 AttemptGrant.argsHash（argsHash == bodyHash 契约） */
  bodyHash: string;
  /** 必须等于 AttemptGrant.targetId */
  targetId: string;
  now?: number;
  /**
   * stop/撤销/急停/旧 run 清理信号；命中时优先 cancelled，
   * 即使同时满足 TTL 到期/参数失败也记 cancelled。
   */
  stopSignal?: boolean | string;
  issuer: RouteTicketIssuer;
  /** RouteTicket TTL，默认 ROUTE_TICKET_TTL_MS */
  ticketTtlMs?: number;
}

export interface AttemptGrantCleanupResult {
  cancelled: number;
  grantIds: string[];
}

export interface AttemptGrantStoreOptions {
  /** 注入时钟，默认 Date.now */
  now?: () => number;
  /** 注入 grantId 生成器，默认 randomUUID */
  generateGrantId?: () => string;
}
