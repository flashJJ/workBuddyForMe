/** v5.3 工作区信任分级：T0/T1 自动，T2 必须确认（T2 不在工具暴露面）。 */

export type WorkspaceTrustLevel = 'T0' | 'T1' | 'T2';

export type WorkspaceTrustAction =
  | 'write'
  | 'append'
  | 'link'
  | 'delete'
  | 'restore'
  | 'correct'
  | 'promote_fact';

export interface WorkspaceTrustDecision {
  level: WorkspaceTrustLevel;
  autoApprove: boolean;
  reason: 't0' | 't1-reversible' | 't1-evidence' | 't1-pending' | 't2-confirm';
}

export function classifyWorkspaceAction(action: WorkspaceTrustAction): WorkspaceTrustLevel {
  if (action === 'write' || action === 'append' || action === 'link') return 'T0';
  if (action === 'delete' || action === 'restore') return 'T1';
  if (action === 'correct' || action === 'promote_fact') return 'T1';
  return 'T2';
}

export function decideWorkspaceTrust(input: {
  action: WorkspaceTrustAction;
  hasEvidence?: boolean;
  confidence?: number;
}): WorkspaceTrustDecision {
  const level = classifyWorkspaceAction(input.action);
  if (level === 'T0') return { level, autoApprove: true, reason: 't0' };
  if (level === 'T2') return { level, autoApprove: false, reason: 't2-confirm' };
  if (input.action === 'delete' || input.action === 'restore') {
    return { level, autoApprove: true, reason: 't1-reversible' };
  }
  const threshold = input.action === 'promote_fact' ? 0.8 : 0.7;
  const ok = Boolean(input.hasEvidence) && (input.confidence ?? 0) >= threshold;
  return {
    level,
    autoApprove: ok,
    reason: ok ? 't1-evidence' : 't1-pending',
  };
}
