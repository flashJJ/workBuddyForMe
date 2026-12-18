import type { AuditService } from '@wbfm/core/governance';

/** v7.10 Task 0（TR-0.10）：内部 redeem 审计 sink（只暴露 safeAppend，避免路由持有整张审计表） */
export type ActionTicketAuditSink = Pick<AuditService, 'safeAppend'>;

let sharedSink: ActionTicketAuditSink | null = null;

/** 容器启动建好 AuditService 后注册；未注册时内部 redeem 不写审计但仍按原协议响应 */
export function setActionTicketAuditSink(sink: ActionTicketAuditSink | null): void {
  sharedSink = sink;
}

/** 每次请求动态读取，便于容器装配与测试替换 */
export function getActionTicketAuditSink(): ActionTicketAuditSink | null {
  return sharedSink;
}

/** 仅测试：替换/重置全局 sink，避免用例间串审计 */
export function setActionTicketAuditSinkForTest(sink: ActionTicketAuditSink | null): void {
  sharedSink = sink;
}
