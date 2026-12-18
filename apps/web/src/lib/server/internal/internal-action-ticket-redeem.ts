import { z } from 'zod';
import {
  TRUSTED_ARG_FIELDS,
  parseStrictJsonObject,
} from '@wbfm/shared/schemas';
import { getInternalControlToken } from '@wbfm/core/computer';
import type { RedeemRecheck, TicketStore } from '@wbfm/core/services';
import { guardInternalRequest, internalJson } from './internal-route';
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

/** Task 0 默认 fail-closed 复核：真实目标/停止/代际复核由 Task 2/3 接线前不允许 allow */
export const failClosedRedeemRecheck: RedeemRecheck = () => ({
  ok: false,
  reasonCode: 'RECHECK_FAILED',
});

export interface ActionTicketRedeemDeps {
  store?: TicketStore;
  recheck?: RedeemRecheck;
  /** 测试注入；默认读取 core 启动闭包内部凭证 */
  getExpectedToken?: () => string | null;
}

export type ActionTicketRedeemHandler = (request: Request) => Promise<Response>;

/** POST /api/internal/v1/action-tickets/redeem：RouteTicket 唯一原子核销点（R1-1/R1-2） */
export function createActionTicketRedeemHandler(
  deps: ActionTicketRedeemDeps = {},
): ActionTicketRedeemHandler {
  const recheck = deps.recheck ?? failClosedRedeemRecheck;
  const getExpectedToken = deps.getExpectedToken ?? getInternalControlToken;
  return async (request: Request): Promise<Response> => {
    // 每次请求解析共享存储：测试/后续装配可替换单例，且不在模块加载期固化
    const store = deps.store ?? getActionTicketStore();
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
    if (result.status === 200) {
      return internalJson(200, { decision: 'allow', leaseUntil: result.leaseUntil });
    }
    if (result.status === 403) {
      return internalJson(403, {
        decision: 'deny',
        errorCode: 'ticket_denied',
        reasonCode: result.reasonCode,
      });
    }
    if (result.status === 409) {
      return internalJson(409, {
        errorCode: 'ticket_in_use',
        reasonCode: result.reasonCode,
      });
    }
    if (result.status === 404) return internalJson(404, { errorCode: 'ticket_not_found' });
    return internalJson(500, { errorCode: 'internal_error' });
  };
}

export const handleActionTicketRedeem = createActionTicketRedeemHandler();
