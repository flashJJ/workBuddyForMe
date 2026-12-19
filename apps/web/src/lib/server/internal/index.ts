/** @域 barrel lib/server/internal：core 内部端点守卫、核销处理与 TicketStore 单例（v7.10 Task 0） */
export {
  guardInternalRequest,
  internalJson,
  type InternalGuardResult,
} from './internal-route';
export {
  getActionTicketStore,
  setActionTicketStoreForTest,
} from './action-ticket-store';
export {
  getActionTicketAuditSink,
  setActionTicketAuditSink,
  setActionTicketAuditSinkForTest,
  type ActionTicketAuditSink,
} from './action-ticket-audit';
export {
  createActionTicketRedeemHandler,
  handleActionTicketRedeem,
  failClosedRedeemRecheck,
  setActionTicketRedeemRecheck,
  getActionTicketRedeemRecheck,
  type ActionTicketRedeemDeps,
  type ActionTicketRedeemHandler,
} from './internal-action-ticket-redeem';
