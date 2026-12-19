import type { AuditService } from '@wbfm/core/governance';

/** v7.10 Task 0（TR-0.10）：内部 redeem 审计 sink（只暴露 safeAppend，避免路由持有整张审计表） */
export type ActionTicketAuditSink = Pick<AuditService, 'safeAppend'>;

const AUDIT_SINK_GLOBAL_KEY = '__WBFM_ACTION_TICKET_AUDIT_SINK__' as const;
type AuditSinkHolder = { [AUDIT_SINK_GLOBAL_KEY]?: ActionTicketAuditSink | null };
function sinkHolder(): AuditSinkHolder {
  return globalThis as AuditSinkHolder;
}

/** 容器启动建好 AuditService 后注册；未注册时内部 redeem 不写审计但仍按原协议响应 */
export function setActionTicketAuditSink(sink: ActionTicketAuditSink | null): void {
  sinkHolder()[AUDIT_SINK_GLOBAL_KEY] = sink;
}

/** 每次请求动态读取（跨 route chunk 共享） */
export function getActionTicketAuditSink(): ActionTicketAuditSink | null {
  return sinkHolder()[AUDIT_SINK_GLOBAL_KEY] ?? null;
}

/** 仅测试：替换/重置全局 sink，避免用例间串审计 */
export function setActionTicketAuditSinkForTest(sink: ActionTicketAuditSink | null): void {
  sinkHolder()[AUDIT_SINK_GLOBAL_KEY] = sink;
}
