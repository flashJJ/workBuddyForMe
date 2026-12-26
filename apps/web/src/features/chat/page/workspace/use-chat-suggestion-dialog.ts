'use client';

import * as React from 'react';
import type { Conversation } from '@wbfm/shared/types';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useProjectMutations } from '@/features/projects';

/**
 * v7.43：AI 建议归类弹窗状态与显式采纳动作（从 workspace actions 外提，守 260 行预警）。
 * 仅未归档、未分组工作会话可打开；existing 走既有 move，new 先创建项目再 move。
 */
export function useChatSuggestionDialog(args: {
  move: (conversation: { id: string }, projectId: string | null) => Promise<boolean>;
}) {
  const { move } = args;
  const toast = useToast();
  const { t } = useI18n();
  const projectMutations = useProjectMutations();
  const [target, setTarget] = React.useState<{ id: string; title: string } | null>(null);
  const [batchOpen, setBatchOpen] = React.useState(false);

  const openSuggest = (conversation: Conversation) => {
    if (
      conversation.projectId ||
      conversation.archivedAt ||
      (conversation.kind ?? 'work') !== 'work'
    ) {
      return;
    }
    setTarget({ id: conversation.id, title: conversation.title });
  };
  const closeSuggest = () => setTarget(null);

  const adoptExisting = async (conversationId: string, projectId: string): Promise<boolean> => {
    return move({ id: conversationId }, projectId);
  };

  const createAndAdopt = async (
    conversationId: string,
    draft: { name: string; emoji: string | null; description: string },
  ): Promise<boolean> => {
    let project: { id: string; name: string };
    try {
      project = await projectMutations.create.mutateAsync({
        name: draft.name,
        emoji: draft.emoji,
        color: null,
        description: draft.description,
        instructions: '',
        defaultAssistantId: null,
        knowledgeBaseIds: [],
        workingDirectory: null,
        pinned: false,
      });
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.suggest.createFailed' }));
      return false;
    }
    const ok = await move({ id: conversationId }, project.id);
    if (ok) return true;
    toast.error(t('project.suggest.createdButMoveFailed', { name: project.name }));
    return true;
  };

  return {
    suggestionDialog: {
      open: Boolean(target),
      conversationId: target?.id ?? null,
      conversationTitle: target?.title ?? '',
    },
    openSuggest,
    closeSuggest,
    batchSuggestionDialog: { open: batchOpen },
    openSuggestBatch: () => setBatchOpen(true),
    closeSuggestBatch: () => setBatchOpen(false),
    adoptExisting,
    createAndAdopt,
  };
}
