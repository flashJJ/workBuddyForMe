import {
  MessageSquare,
  Library,
  Bot,
  Settings,
  NotebookPen,
  MonitorCog,
  Users,
  Workflow,
  ClipboardList,
  ShieldAlert,
  ScrollText,
  ListTodo,
  Package,
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '@wbfm/shared/i18n';

export type NavGroup = 'primary' | 'workbench';

export interface NavItem {
  href: string;
  labelKey: MessageKey;
  descriptionKey: MessageKey;
  icon: LucideIcon;
  /** v7.14：primary=侧栏常驻主入口；workbench=收进可折叠“工作台”分组（路由不变） */
  group: NavGroup;
}

/** 侧边栏模块导航（唯一事实源；文案走 i18n 键，组件内 t() 解析） */
export const NAV_ITEMS: NavItem[] = [
  {
    href: '/chat',
    labelKey: 'nav.chat.label',
    descriptionKey: 'nav.chat.description',
    icon: MessageSquare,
    group: 'primary',
  },
  {
    href: '/tasks',
    labelKey: 'nav.tasks.label',
    descriptionKey: 'nav.tasks.description',
    icon: MonitorCog,
    group: 'workbench',
  },
  {
    href: '/reports',
    labelKey: 'nav.reports.label',
    descriptionKey: 'nav.reports.description',
    icon: ClipboardList,
    group: 'workbench',
  },
  {
    href: '/approvals',
    labelKey: 'nav.approvals.label',
    descriptionKey: 'nav.approvals.description',
    icon: ShieldAlert,
    group: 'workbench',
  },
  {
    href: '/audit',
    labelKey: 'nav.audit.label',
    descriptionKey: 'nav.audit.description',
    icon: ScrollText,
    group: 'workbench',
  },
  {
    href: '/plans',
    labelKey: 'nav.plans.label',
    descriptionKey: 'nav.plans.description',
    icon: ListTodo,
    group: 'workbench',
  },
  {
    href: '/capabilities',
    labelKey: 'nav.capabilities.label',
    descriptionKey: 'nav.capabilities.description',
    icon: Package,
    group: 'workbench',
  },
  {
    href: '/meetings',
    labelKey: 'meeting.nav',
    descriptionKey: 'meeting.subtitle',
    icon: Users,
    group: 'primary',
  },
  {
    href: '/flows',
    labelKey: 'nav.flows.label',
    descriptionKey: 'nav.flows.description',
    icon: Workflow,
    group: 'workbench',
  },
  {
    href: '/knowledge',
    labelKey: 'nav.knowledge.label',
    descriptionKey: 'nav.knowledge.description',
    icon: Library,
    group: 'workbench',
  },
  {
    href: '/assistants',
    labelKey: 'nav.assistants.label',
    descriptionKey: 'nav.assistants.description',
    icon: Bot,
    group: 'workbench',
  },
  {
    href: '/journal',
    labelKey: 'nav.journal.label',
    descriptionKey: 'nav.journal.description',
    icon: NotebookPen,
    group: 'primary',
  },
  {
    href: '/settings',
    labelKey: 'nav.settings.label',
    descriptionKey: 'nav.settings.description',
    icon: Settings,
    group: 'primary',
  },
];

export const PRIMARY_NAV_ITEMS = NAV_ITEMS.filter((item) => item.group === 'primary');
export const WORKBENCH_NAV_ITEMS = NAV_ITEMS.filter((item) => item.group === 'workbench');
export const WORKBENCH_NAV_STORAGE_KEY = 'wbfm.sidebar.workbench.open';
