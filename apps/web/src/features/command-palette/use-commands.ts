'use client';

import * as React from 'react';
import type { Command } from '@wbfm/shared/command';
import { useAssistants } from '@/lib/hooks/assistant';
import { useConversationMutations, useConversations } from '@/lib/hooks/chat';
import { usePendingApprovals } from '@/lib/hooks/use-pending-approvals';
import { useProjects } from '@/features/projects';
import { createRecentConversationCommands } from '@/lib/commands/command-catalog';
import { createHelpCommands } from './help-commands';
import { openGlobalSearch } from '@/features/global-search';
import { createNavigationAndCreateCommands } from './navigation-commands';
import { API } from '@/lib/api/endpoints';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useToast } from '@/components/common/toast';
import { useTheme } from '@/components/theme/theme-provider';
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
  const { toggleTheme } = useTheme();
  const { count: pendingApprovalCount } = usePendingApprovals();
  // 最近会话快速切换：与对话页/全局快捷键宿主共用同一查询键（limit 50），命令只取前 8 条
  const { data: recentConversations } = useConversations(undefined, 'work', {
    limit: 50,
    includeArchived: false,
  });
  const { data: projects } = useProjects({ includeArchived: false });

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
      ...createRecentConversationCommands(recentConversations ?? [], t, navigate, 8, {
        assistants: assistants ?? [],
        projects: projects ?? [],
      }),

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
        action: () => {
          toggleTheme();
          close();
        },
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
    projects,
    navigate,
    close,
    toast,
    t,
    toggleTheme,
    pendingApprovalCount,
  ]);
}

/** 命令目录（最近会话命令 + 图标映射）迁至 `lib/commands/command-catalog.ts` 保持本文件精简；此处保留 re-export 兼容既有调用/测试。 */
export {
  COMMAND_ICONS,
  commandIconFor,
  createRecentConversationCommands,
} from '@/lib/commands/command-catalog';
