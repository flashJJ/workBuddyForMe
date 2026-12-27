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
// v7.67 M2：内部观察分析端点装配器（desktop main 持内部凭证上传内存帧；路由层注入服务容器分析器）
export {
  createObservationAnalyzeHandler,
  createObservationClearHandler,
  type ObservationAnalyzeDeps,
  type ObservationAnalyzeHandler,
} from './observation-analyze';
