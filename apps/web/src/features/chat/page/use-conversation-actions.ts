'use client';

import * as React from 'react';
import type { Conversation } from '@wbfm/shared/types';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useConversationMutations } from '@/lib/hooks/chat';

/**
 * v2.35：会话重命名/删除的提交与提示（从 chat-page 抽出，控制页面体量）。
 * v7.40：增加移动到项目（或未分组）/ 置顶 / 归档。
 * 删除或归档当前会话时通过 onActiveRemoved 通知页面清空选中态。
 */
export function useConversationActions(
  conversationId: string | null,
  onActiveRemoved: (id: string) => void,
) {
  const mutations = useConversationMutations();
  const toast = useToast();
  const confirm = useConfirm();
  const { t } = useI18n();
  const onRemovedRef = React.useRef(onActiveRemoved);
  onRemovedRef.current = onActiveRemoved;

  // Electron 渲染进程不支持 window.prompt，统一使用应用内弹窗
  const submitRename = async (id: string, title: string): Promise<boolean> => {
    try {
      await mutations.rename.mutateAsync({ id, title });
      return true;
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'toast.renameFailed' }));
      return false;
    }
  };

  const remove = async (conversation: { id: string; title: string }): Promise<void> => {
    if (
      !(await confirm({
        title: t('chat.deleteConversationTitle'),
        description: t('chat.deleteConversationConfirm', { title: conversation.title }),
        confirmText: t('common.actions.delete'),
        cancelText: t('common.actions.cancel'),
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await mutations.remove.mutateAsync(conversation.id);
      if (conversationId === conversation.id) onRemovedRef.current(conversation.id);
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'toast.deleteFailed' }));
    }
  };

  /** v7.40：移动会话到项目（null=移出到未分组）；返回是否成功，供弹窗决定是否关闭 */
  const move = async (conversation: { id: string }, projectId: string | null): Promise<boolean> => {
    try {
      await mutations.updateConversation.mutateAsync({ id: conversation.id, projectId });
      toast.success(projectId ? t('project.moved') : t('project.movedToUngrouped'));
      return true;
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.moveFailed' }));
      return false;
    }
  };

  const togglePin = async (conversation: Conversation): Promise<void> => {
    try {
      await mutations.updateConversation.mutateAsync({
        id: conversation.id,
        pinned: !conversation.pinned,
      });
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.pinFailed' }));
    }
  };

  const toggleArchive = async (conversation: Conversation): Promise<void> => {
    const archiving = !conversation.archivedAt;
    try {
      await mutations.updateConversation.mutateAsync({
        id: conversation.id,
        archivedAt: archiving ? new Date().toISOString() : null,
      });
      if (archiving && conversationId === conversation.id) onRemovedRef.current(conversation.id);
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.archiveFailed' }));
    }
  };

  return { submitRename, remove, move, togglePin, toggleArchive };
}
