// ============================== RouteTicket ==============================

export const ROUTE_TICKET_STATES = [
  'issued',
  'redeeming',
  'redeemed',
  'denied',
  'cancelled',
  'expired',
  'outcome_unknown',
] as const;

export type RouteTicketState = (typeof ROUTE_TICKET_STATES)[number];

export interface RouteTicket {
  ticketId: string;
  grantId: string;
  runId: string;
  callId: string;
  attemptId: string;
  route: string;
  bodyHash: string;
  targetId: string;
  observationGeneration: number;
  stopEpoch: number;
  runGeneration: number;
  issuedAt: number;
  expiresAt: number;
  state: RouteTicketState;
  reasonCode?: string;
  leaseUntil?: number;
}

export interface RouteTicketIssueInput {
  /** 测试可注入；默认 randomBytes(16).toString('base64url') */
  ticketId?: string;
  grantId: string;
  runId: string;
  callId: string;
  attemptId: string;
  route: string;
  bodyHash: string;
  targetId: string;
  observationGeneration: number;
  stopEpoch: number;
  runGeneration: number;
  issuedAt?: number;
  /** 不传则 issuedAt + ttlMs（默认 ROUTE_TICKET_TTL_MS） */
  expiresAt?: number;
  ttlMs?: number;
}

export const TICKET_REASON_CODES = [
  'TICKET_CANCELLED',
  'TICKET_EXPIRED',
  'TICKET_IN_USE',
  'TICKET_ALREADY_REDEEMED',
  'TICKET_ALREADY_DENIED',
  'TICKET_OUTCOME_UNKNOWN',
  'TICKET_REVOKED',
  'STOP_EPOCH_CHANGED',
  'RUN_CANCELLED',
  'RUN_NOT_REGISTERED',
  'TARGET_STALE',
  'GENERATION_MISMATCH',
  'BODY_HASH_MISMATCH',
  'ROUTE_MISMATCH',
  'RECHECK_FAILED',
  'TICKET_NOT_FOUND',
] as const;

export type TicketReasonCode =
  | (typeof TICKET_REASON_CODES)[number]
  | (string & Record<never, never>);

export const REDEEM_ERROR_CODES = [
  'ticket_not_found',
  'ticket_denied',
  'ticket_in_use',
] as const;

export type RedeemErrorCode = (typeof REDEEM_ERROR_CODES)[number];

export type RedeemRecheckResult =
  | { ok: true }
  | { ok: false; reasonCode: string };

export type RedeemRecheck = (
  ticket: RouteTicket,
) => RedeemRecheckResult | Promise<RedeemRecheckResult>;

export interface RedeemInput {
  ticketId: string;
  route: string;
  bodyHash: string;
  targetId?: string;
  observationGeneration?: number;
  stopEpoch?: number;
  runGeneration?: number;
  /** 覆盖构造时的 now()（默认 Date.now） */
  now?: number;
  /** 最终目标/停止复核（同步或异步） */
  recheck?: RedeemRecheck;
}

export interface RedeemDeps {
  recheck?: RedeemRecheck;
}

/** redeem 响应体：绝不回显 ticketId */
export interface RedeemResult {
  status: number;
  decision?: 'allow' | 'deny';
  errorCode?: RedeemErrorCode;
  reasonCode?: string;
  leaseUntil?: number;
}

export interface RouteTicketMutationResult {
  ok: boolean;
  changed: boolean;
  ticket: RouteTicket | null;
  errorCode?: string;
  reasonCode?: string;
}

export interface TicketCancelRunResult {
  cancelled: number;
  ticketIds: string[];
}

export interface TicketStoreOptions {
  /** 注入时钟，默认 Date.now */
  now?: () => number;
  /** 注入 ticketId 生成器，默认 randomBytes(16).toString('base64url') */
  generateTicketId?: () => string;
}
