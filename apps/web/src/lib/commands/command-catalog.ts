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
  ScrollText,
  ListTodo,
  Package,
  Users,
  NotebookPen,
  type LucideIcon,
} from 'lucide-react';
import type { Command } from '@wbfm/shared/command';
import type { Assistant, Conversation, ProjectSummary } from '@wbfm/shared/types';
import type { useI18n } from '@/lib/i18n/use-i18n';

/**
 * 最近会话快速切换命令（2027-01-02）：把会话列表映射为 `conv:open:<id>` 命令，
 * 标题即命令 label（可直接按标题模糊搜索），置顶/最近由列表顺序与描述区分，点击进入 `/chat?conversation=` 深链；
 * 带上下文时在描述中显示项目名（优先）或助手名，并把两者纳入关键词便于按项目/助手搜索。
 */
export function createRecentConversationCommands(
  conversations: Conversation[],
  t: ReturnType<typeof useI18n>['t'],
  navigate: (href: string) => void,
  limit = 8,
  context: { assistants?: Assistant[]; projects?: ProjectSummary[] } = {},
): Command[] {
  const ck = 'commandPalette.commands';
  return conversations.slice(0, limit).map((conversation) => {
    const projectName = conversation.projectId
      ? context.projects?.find((project) => project.id === conversation.projectId)?.name
      : undefined;
    const assistantName = context.assistants?.find(
      (assistant) => assistant.id === conversation.assistantId,
    )?.name;
    const baseDescription = conversation.pinned
      ? t(`${ck}.convPinned`)
      : t(`${ck}.convRecent`);
    const contextLabel = projectName ?? assistantName;
    return {
      id: `conv:open:${conversation.id}`,
      label: conversation.title || t(`${ck}.convUntitled`),
      description: contextLabel ? `${contextLabel} · ${baseDescription}` : baseDescription,
      group: 'conversation',
      keywords: [
        'conversation',
        'chat',
        '会话',
        '对话',
        '切换',
        '最近',
        ...(projectName ? [projectName] : []),
        ...(assistantName ? [assistantName] : []),
      ],
      action: () => navigate(`/chat?conversation=${encodeURIComponent(conversation.id)}`),
    };
  });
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
  'nav:reports': ClipboardList,
  'nav:approvals': ShieldAlert,
  'nav:audit': ScrollText,
  'nav:plans': ListTodo,
  'nav:capabilities': Package,
  'nav:flows': Workflow,
  'nav:knowledge': Library,
  'nav:assistants': Bot,
  'nav:meetings': Users,
  'nav:journal': NotebookPen,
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
