/** v7.10 Task 1：桌面动作策略子域 barrel */
export * from './desktop-action-policy';
export * from './desktop-batch-grants';
export { deriveServerDesktopTargetId, isServerDerivedDesktopTarget, isServerDerivedDesktopTicket } from './desktop-derived-target';
export * from './desktop-mcp-policy';
export * from './desktop-origin-policy';
export * from './desktop-path-policy';
export {
  buildActionPolicyDecision,
  safePolicyFingerprint,
  sha256Hex,
  type DesktopTargetSummary,
} from './desktop-policy-binding';
export type { DesktopPolicyEval } from './desktop-policy-types';
