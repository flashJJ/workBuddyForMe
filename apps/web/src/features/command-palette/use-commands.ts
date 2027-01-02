'use client';

import * as React from 'react';
import {
  MessageSquarePlus,
  MessageSquare,
  Bot,
  Library,
  Settings,
  Download,
  RefreshCw,
  Search,
  ClipboardList,
  Workflow,
  FileText,
  Keyboard,
  SlidersHorizontal,
  ShieldAlert,
  type LucideIcon,
} from 'lucide-react';
import type { Command } from '@wbfm/shared/command';
import type { Conversation } from '@wbfm/shared/types';
import { useAssistants } from '@/lib/hooks/assistant';
import { useConversationMutations, useConversations } from '@/lib/hooks/chat';
import { usePendingApprovals } from '@/lib/hooks/use-pending-approvals';
import { createHelpCommands } from './help-commands';
import { openGlobalSearch } from '@/features/global-search';
import { createNavigationAndCreateCommands } from './navigation-commands';
import { API } from '@/lib/api/endpoints';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useToast } from '@/components/common/toast';
import { SETTINGS_SECTIONS, settingsPanelAnchor } from '@/lib/settings/catalog';

interface UseCommandsOptions {
  navigate: (href: string) => void;
  close: () => void;
}

/**
 * 内置命令注册（M5）。
 * 依赖助手列表（新建会话需要 assistantId）与会话创建 mutation。
 * 命令按 group 分组：navigation / conversation / assistant / settings / update。
 */
export function useCommands({ navigate, close }: UseCommandsOptions): Command[] {
  const { data: assistants } = useAssistants();
  const conversationMutations = useConversationMutations();
  const toast = useToast();
  const { t } = useI18n();
  const { count: pendingApprovalCount } = usePendingApprovals();
  // 最近会话快速切换：与对话页/全局快捷键宿主共用同一查询键（limit 50），命令只取前 8 条
  const { data: recentConversations } = useConversations(undefined, 'work', {
    limit: 50,
    includeArchived: false,
  });

  return React.useMemo<Command[]>(() => {
    const firstAssistantId = assistants?.[0]?.id;
    const ck = 'commandPalette.commands';

    // 已在设置页时只改 hash，交给页面的 hashchange 滚动定位；否则带 hash 跳转
    const openSettings = (anchor: string) => {
      const path = typeof window === 'undefined' ? '' : window.location.pathname.replace(/\/$/, '');
      if (path.endsWith('/settings')) {
        window.location.hash = `#${anchor}`;
        close();
        return;
      }
      navigate(`/settings#${anchor}`);
    };

    const commands: Command[] = [
      // ── 快捷键与用法（v4.18：首组，避免能力只存在于文档） ──
      ...createHelpCommands({
        t,
        navigate,
        openSettings,
        notify: (message) => toast.info(message),
      }),
      ...createNavigationAndCreateCommands({ t, navigate, pendingApprovals: pendingApprovalCount }),

      // ── 会话 ──
      {
        id: 'conv:new',
        label: t(`${ck}.convNew.label`),
        description: firstAssistantId
          ? t(`${ck}.convNew.description`)
          : t(`${ck}.convNew.disabled`),
        group: 'conversation',
        keywords: ['new', '新建', '创建', '对话', 'conversation'],
        disabled: !firstAssistantId,
        action: async () => {
          if (!firstAssistantId) return;
          try {
            const conv = await conversationMutations.create.mutateAsync({
              assistantId: firstAssistantId,
              title: t('chat.newConversationTitle'),
            });
            navigate(`/chat`);
            toast.success(t('toast.conversationCreated', { title: conv.title }));
          } catch {
            toast.error(t('toast.conversationCreateFailed'));
          }
        },
      },
      {
        id: 'conv:search',
        label: t(`${ck}.convSearch.label`),
        description: t(`${ck}.convSearch.description`),
        group: 'conversation',
        keywords: ['search', '搜索', '历史', '对话', 'history'],
        action: () => openGlobalSearch(),
      },
      {
        id: 'conv:export',
        label: t(`${ck}.convExport.label`),
        description: t(`${ck}.convExport.description`),
        group: 'conversation',
        keywords: ['export', 'share', '导出', '分享'],
        action: () => {
          const convId =
            typeof window === 'undefined'
              ? null
              : new URLSearchParams(window.location.search).get('conversation');
          if (!convId) {
            navigate('/chat');
            toast.info(t(`${ck}.convExportHint`));
            return;
          }
          window.open(API.exportSession('chat', convId), '_blank');
        },
      },
      ...createRecentConversationCommands(recentConversations ?? [], t, navigate),

      // ── 助手 ──
      {
        id: 'asst:switch',
        label: t(`${ck}.asstSwitch.label`),
        description: t(`${ck}.asstSwitch.description`),
        group: 'assistant',
        keywords: ['switch', '切换', '助手'],
        action: () => navigate('/assistants'),
      },

      // ── 设置（深链到分组 / 具体面板） ──
      {
        id: 'set:providers',
        label: t(`${ck}.setProviders.label`),
        description: t(`${ck}.setProviders.description`),
        group: 'settings',
        keywords: ['provider', '供应商', '模型', 'api'],
        action: () => openSettings(settingsPanelAnchor('providers')),
      },
      {
        id: 'set:theme',
        label: t(`${ck}.setTheme.label`),
        description: t(`${ck}.setTheme.description`),
        group: 'settings',
        keywords: ['theme', '主题', '深色', '浅色', 'dark', 'light'],
        action: () => openSettings(settingsPanelAnchor('appearance')),
      },
      ...SETTINGS_SECTIONS.map((section) => ({
        id: `set:section:${section.id}`,
        label: t(section.labelKey),
        description: t(`${ck}.settingsSection.description`),
        group: 'settings' as const,
        keywords: ['settings', '设置', section.id],
        action: () => openSettings(`setting-${section.id}`),
      })),

      // ── 更新 ──
      {
        id: 'upd:check',
        label: t(`${ck}.updCheck.label`),
        description: t(`${ck}.updCheck.description`),
        group: 'update',
        keywords: ['update', '检查', '更新', '版本'],
        action: () => navigate('/settings#panel-about'),
      },
    ];

    return commands;
  }, [
    assistants,
    conversationMutations,
    recentConversations,
    navigate,
    close,
    toast,
    t,
    pendingApprovalCount,
  ]);
}

/**
 * 最近会话快速切换命令（2027-01-02）：把会话列表映射为 `conv:open:<id>` 命令，
 * 标题即命令 label（可直接按标题模糊搜索），置顶/最近由列表顺序与描述区分，点击进入 `/chat?conversation=` 深链。
 */
export function createRecentConversationCommands(
  conversations: Conversation[],
  t: ReturnType<typeof useI18n>['t'],
  navigate: (href: string) => void,
  limit = 8,
): Command[] {
  const ck = 'commandPalette.commands';
  return conversations.slice(0, limit).map((conversation) => ({
    id: `conv:open:${conversation.id}`,
    label: conversation.title || t(`${ck}.convUntitled`),
    description: conversation.pinned
      ? t(`${ck}.convPinned`)
      : t(`${ck}.convRecent`),
    group: 'conversation',
    keywords: ['conversation', 'chat', '会话', '对话', '切换', '最近'],
    action: () => navigate(`/chat?conversation=${encodeURIComponent(conversation.id)}`),
  }));
}

/** 命令图标解析：动态会话命令回退到会话图标，其余按静态映射 */
export function commandIconFor(id: string): LucideIcon | undefined {
  if (COMMAND_ICONS[id]) return COMMAND_ICONS[id];
  return id.startsWith('conv:open:') ? MessageSquare : undefined;
}

/** 命令图标映射（按 id 取，用于面板渲染） */
export const COMMAND_ICONS: Record<string, LucideIcon> = {
  'nav:chat': MessageSquarePlus,
  'nav:tasks': ClipboardList,
  'nav:approvals': ShieldAlert,
  'nav:flows': Workflow,
  'nav:knowledge': Library,
  'nav:assistants': Bot,
  'nav:settings': Settings,
  'kb:new': Library,
  'flow:new': Workflow,
  'assistant:new': Bot,
  'card:new': FileText,
  'help:shortcuts': Keyboard,
  'help:shortcuts-customize': SlidersHorizontal,
  'conv:new': MessageSquarePlus,
  'conv:search': Search,
  'conv:export': Download,
  'asst:switch': Bot,
  'set:providers': Settings,
  'set:theme': Settings,
  'upd:check': RefreshCw,
};
