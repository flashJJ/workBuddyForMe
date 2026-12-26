'use client';

import * as React from 'react';
import type { Conversation } from '@wbfm/shared/types';
import type { ChatWorkspaceData } from './use-chat-workspace-data';

/**
 * v7.41：移动会话弹窗状态与提交（从 workspace actions 外提，守 260 行预警）。
 */
export function useChatMoveDialog(args: {
  workspace: ChatWorkspaceData;
  conversationId: string | null;
  currentConversation: Conversation | null;
  move: (conversation: { id: string }, projectId: string | null) => Promise<boolean>;
}) {
  const { workspace, conversationId, currentConversation, move } = args;
  const [moveTarget, setMoveTarget] = React.useState<{
    id: string | null;
    title: string;
    projectId: string | null;
  } | null>(null);

  const openMove = (conversation: Conversation | null) => {
    if (conversation) {
      setMoveTarget({
        id: conversation.id,
        title: conversation.title,
        projectId: conversation.projectId ?? null,
      });
      return;
    }
    if (conversationId) {
      setMoveTarget({
        id: conversationId,
        title: currentConversation?.title ?? '',
        projectId: currentConversation?.projectId ?? null,
      });
      return;
    }
    setMoveTarget({ id: null, title: '', projectId: workspace.pendingProjectId });
  };

  const submitMove = async (projectId: string | null): Promise<boolean> => {
    const target = moveTarget;
    if (!target) return true;
    if (!target.id) {
      workspace.setPendingProjectId(projectId);
      setMoveTarget(null);
      return true;
    }
    const ok = await move({ id: target.id }, projectId);
    if (ok) setMoveTarget(null);
    return ok;
  };

  return {
    moveDialog: {
      open: Boolean(moveTarget),
      conversationTitle: moveTarget?.title ?? '',
      currentProjectId: moveTarget?.projectId ?? null,
    },
    openMove,
    closeMove: () => setMoveTarget(null),
    submitMove,
  };
}
