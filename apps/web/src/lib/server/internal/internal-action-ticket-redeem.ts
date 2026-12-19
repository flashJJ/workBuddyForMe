import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  TRUSTED_ARG_FIELDS,
  parseStrictJsonObject,
  type OperationBinding,
} from '@wbfm/shared/schemas';
import { getInternalControlToken } from '@wbfm/core/computer';
import type { AuditAppendInput } from '@wbfm/core/governance';
import { LEASE_UNTIL_MS, type RedeemRecheck, type TicketStore } from '@wbfm/core/services';
import { guardInternalRequest, internalJson } from './internal-route';
import { getActionTicketAuditSink, type ActionTicketAuditSink } from './action-ticket-audit';
import { getActionTicketStore } from './action-ticket-store';

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/** 内部 redeem 信封严格 schema：仅允许 §1.1/§2.2 列出的绑定字段 */
const redeemEnvelopeSchema = z.object({
  ticketId: z.string().min(1).max(256),
  route: z.string().min(1).max(200).regex(/^\//),
  bodyHash: z.string().regex(/^[0-9a-f]{64}$/),
  targetId: z.string().min(1).max(256).optional(),
  observationGeneration: z.number().int().nonnegative().max(MAX_SAFE).optional(),
  stopEpoch: z.number().int().nonnegative().max(MAX_SAFE).optional(),
  runGeneration: z.number().int().nonnegative().max(MAX_SAFE).optional(),
}).strict();

/** 信封合法字段；其余 TRUSTED_ARG_FIELDS 出现即 trusted_field_injected，不静默剥离 */
const ALLOWED_ENVELOPE_FIELDS = new Set([
  'ticketId', 'route', 'bodyHash', 'targetId',
  'observationGeneration', 'stopEpoch', 'runGeneration',
]);
const FORBIDDEN_INJECTED_FIELDS = new Set<string>(
  TRUSTED_ARG_FIELDS.filter((field) => !ALLOWED_ENVELOPE_FIELDS.has(field)),
);

/** Task 0 默认 fail-closed 复核：未注册生产复核前不允许 allow */
export const failClosedRedeemRecheck: RedeemRecheck = () => ({
  ok: false,
  reasonCode: 'RECHECK_FAILED',
});

const REDEEM_RECHECK_GLOBAL_KEY = '__WBFM_ACTION_TICKET_REDEEM_RECHECK__' as const;
type RedeemRecheckHolder = { [REDEEM_RECHECK_GLOBAL_KEY]?: RedeemRecheck | null };
function recheckHolder(): RedeemRecheckHolder {
  return globalThis as RedeemRecheckHolder;
}

/** v7.10 Task 4：容器装配完成后注册在线 redeem 复核（跨 route chunk 共享）；null 回到 fail-closed */
export function setActionTicketRedeemRecheck(recheck: RedeemRecheck | null): void {
  recheckHolder()[REDEEM_RECHECK_GLOBAL_KEY] = recheck;
}

export function getActionTicketRedeemRecheck(): RedeemRecheck {
  return recheckHolder()[REDEEM_RECHECK_GLOBAL_KEY] ?? failClosedRedeemRecheck;
}

export interface ActionTicketRedeemDeps {
  store?: TicketStore;
  recheck?: RedeemRecheck;
  /** 测试注入；默认读取 core 启动闭包内部凭证 */
  getExpectedToken?: () => string | null;
  /** 审计 sink；缺省动态读取容器注册的全局 sink，null 表示不写审计 */
  audit?: ActionTicketAuditSink | null;
}

export type ActionTicketRedeemHandler = (request: Request) => Promise<Response>;

/** ticketId 脱敏前缀：审计只记 sha256 前 8 位，禁止明文 ticket */
function ticketPrefix(ticketId: string): string {
  return createHash('sha256').update(ticketId).digest('hex').slice(0, 8);
}

/** 审计失败不影响已确定的核销响应，避免响应与票状态不一致 */
function emitTicketAudit(sink: ActionTicketAuditSink | null, input: AuditAppendInput): void {
  if (!sink) return;
  try {
    sink.safeAppend(input);
  } catch {
    // 审计不可用时不改写核销结果
  }
}

function bindingOf(body: { route: string; bodyHash: string }, targetId?: string): OperationBinding {
  return {
    tool: body.route,
    argsHash: body.bodyHash,
    ...(targetId ? { target: { windowId: targetId } } : {}),
  };
}

/** POST /api/internal/v1/action-tickets/redeem：RouteTicket 唯一原子核销点（R1-1/R1-2） */
export function createActionTicketRedeemHandler(
  deps: ActionTicketRedeemDeps = {},
): ActionTicketRedeemHandler {
  const getExpectedToken = deps.getExpectedToken ?? getInternalControlToken;
  return async (request: Request): Promise<Response> => {
    // 每次请求解析共享存储/审计 sink/复核：测试/容器装配可动态替换且不在模块加载期固化
    const recheck = deps.recheck ?? getActionTicketRedeemRecheck();
    const store = deps.store ?? getActionTicketStore();
    const auditSink = deps.audit === undefined ? getActionTicketAuditSink() : deps.audit;
    const guarded = await guardInternalRequest(request, getExpectedToken());
    if (!guarded.ok) return guarded.response;
    const parsed = parseStrictJsonObject(guarded.rawBody);
    if (!parsed.ok) return internalJson(422, { errorCode: parsed.errorCode });
    if (Object.keys(parsed.value).some((key) => FORBIDDEN_INJECTED_FIELDS.has(key))) {
      return internalJson(422, { errorCode: 'trusted_field_injected' });
    }
    const validated = redeemEnvelopeSchema.safeParse(parsed.value);
    if (!validated.success) return internalJson(422, { errorCode: 'invalid_args' });
    const body = validated.data;
    // redeem 前快照票面元数据用于脱敏审计（redeem 后票态/字段可能已变化）
    const before = store.get(body.ticketId);
    const result = await store.redeem(
      {
        ticketId: body.ticketId,
        route: body.route,
        bodyHash: body.bodyHash,
        ...(body.targetId !== undefined ? { targetId: body.targetId } : {}),
        ...(body.observationGeneration !== undefined
          ? { observationGeneration: body.observationGeneration } : {}),
        ...(body.stopEpoch !== undefined ? { stopEpoch: body.stopEpoch } : {}),
        ...(body.runGeneration !== undefined ? { runGeneration: body.runGeneration } : {}),
      },
      { recheck },
    );
    const ticket = before ?? store.get(body.ticketId);
    const prefix = ticketPrefix(body.ticketId);
    const route = ticket?.route ?? body.route;
    const attemptPart = ticket?.attemptId ? `attempt:${ticket.attemptId};` : '';
    const deniedOutcome = `${attemptPart}route:${route};ticket:${prefix};target:${
      ticket?.targetId ?? body.targetId ?? 'unknown'
    };stopEpoch:${ticket?.stopEpoch ?? body.stopEpoch ?? 'unknown'}`;
    if (result.status === 200) {
      emitTicketAudit(auditSink, {
        kind: 'action_ticket_redeemed',
        actor: 'system',
        runId: ticket?.runId ?? null,
        tool: route,
        decision: 'allow',
        reasonCode: 'TICKET_REDEEMED',
        binding: bindingOf(body, ticket?.targetId),
        outcome: `${attemptPart}ticket:${prefix};lease:${LEASE_UNTIL_MS};route:${route}`,
      });
      return internalJson(200, { decision: 'allow', leaseUntil: result.leaseUntil });
    }
    if (result.status === 403) {
      emitTicketAudit(auditSink, {
        kind: 'action_ticket_denied',
        actor: 'system',
        runId: ticket?.runId ?? null,
        tool: route,
        decision: 'deny',
        reasonCode: result.reasonCode,
        binding: bindingOf(body, ticket?.targetId),
        outcome: deniedOutcome,
      });
      return internalJson(403, {
        decision: 'deny',
        errorCode: 'ticket_denied',
        reasonCode: result.reasonCode,
      });
    }
    if (result.status === 409) {
      emitTicketAudit(auditSink, {
        kind: 'action_ticket_denied',
        actor: 'system',
        runId: ticket?.runId ?? null,
        tool: route,
        decision: 'deny',
        reasonCode: result.reasonCode,
        binding: bindingOf(body, ticket?.targetId),
        outcome: deniedOutcome,
      });
      return internalJson(409, {
        errorCode: 'ticket_in_use',
        reasonCode: result.reasonCode,
      });
    }
    if (result.status === 404) {
      emitTicketAudit(auditSink, {
        kind: 'action_ticket_denied',
        actor: 'system',
        runId: null,
        tool: body.route,
        decision: 'deny',
        reasonCode: 'TICKET_NOT_FOUND',
        binding: bindingOf(body, body.targetId),
        outcome: `route:${body.route};ticket:${prefix};reason:TICKET_NOT_FOUND`,
      });
      return internalJson(404, { errorCode: 'ticket_not_found' });
    }
    return internalJson(500, { errorCode: 'internal_error' });
  };
}

export const handleActionTicketRedeem = createActionTicketRedeemHandler();
