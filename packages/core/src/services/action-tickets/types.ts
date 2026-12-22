/**
 * v7.10 Task 0：core AttemptGrant / RouteTicket 状态机契约（纯骨架，不接端点/desktop）。
 * 约束：
 * - 所有状态迁移必须同步 CAS，读写之间不得出现 await；
 * - `ticketId` 仅内部记录，绝不进入 ActionContext、模型、renderer、日志或 redeem 响应体；
 * - 本模块不输出任何日志。
 */
export * from './types/attempt-grant-types';
export * from './types/route-ticket-types';
