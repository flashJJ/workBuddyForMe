/** v7.10 Task 6：Windows-MCP 可选执行后端（默认 disabled；固定版本/遥测关闭/参数策略复用）。 */
export * from './config';
export * from './normalize';
export { WindowsMcpDesktopBackend, WINDOWS_MCP_BACKEND_AUDIT_LIMIT } from './adapter';
export type {
  WindowsMcpBackendAudit, WindowsMcpBackendDeps, WindowsMcpBackendInvokeInput,
  WindowsMcpBackendInvokeResult,
} from './adapter';
