import type { MessageKey } from '@wbfm/shared/i18n';

/** v5.5：工作区动作与角色文案（摘要卡与变更追溯共用） */
const ACTION_KEYS: Record<string, MessageKey> = {
  workspace_create: 'memory.workspace.action.create',
  workspace_update: 'memory.workspace.action.update',
  workspace_delete: 'memory.workspace.action.delete',
  workspace_restore: 'memory.workspace.action.restore',
  workspace_dream_update: 'memory.workspace.action.dreamUpdate',
  workspace_promote_fact: 'memory.workspace.action.promoteFact',
  workspace_review_required: 'memory.workspace.action.reviewRequired',
  workspace_review_approved: 'memory.workspace.action.reviewApproved',
  workspace_review_rejected: 'memory.workspace.action.reviewRejected',
  workspace_auto_approved: 'memory.workspace.action.autoApproved',
  workspace_rolled_back: 'memory.workspace.action.rolledBack',
};

const ACTOR_KEYS: Record<string, MessageKey> = {
  agent: 'memory.workspace.actor.agent',
  dream: 'memory.workspace.actor.dream',
  user: 'memory.workspace.actor.user',
  system: 'memory.workspace.actor.system',
};

export const UNDOABLE_WORKSPACE_ACTIONS = new Set([
  'workspace_create',
  'workspace_update',
  'workspace_delete',
]);

export function workspaceActionLabel(action: string): MessageKey {
  return ACTION_KEYS[action] ?? 'memory.workspace.action.other';
}

export function workspaceActorLabel(actor: string): MessageKey {
  return ACTOR_KEYS[actor] ?? 'memory.workspace.actor.system';
}
