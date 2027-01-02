/** 命令面板导航与新建命令（从 use-commands.ts 外提，守 260 行预警） */
import type { Command } from '@wbfm/shared/command';
import type { useI18n } from '@/lib/i18n/use-i18n';
import { createPetCommands } from './pet-commands';

export function createNavigationAndCreateCommands(params: {
  t: ReturnType<typeof useI18n>['t'];
  navigate: (href: string) => void;
  /** 当前待审批数量：>0 时在「审批中心」命令描述里提醒（与侧栏徽标同一缓存） */
  pendingApprovals?: number;
}): Command[] {
  const { t, navigate, pendingApprovals = 0 } = params;
  const ck = 'commandPalette.commands';
  return [
      // ── 导航 ──
      {
        id: 'nav:chat',
        label: t(`${ck}.navChat.label`),
        description: t(`${ck}.navChat.description`),
        group: 'navigation',
        keywords: ['chat', '对话', '消息'],
        action: () => navigate('/chat'),
      },
      {
        id: 'nav:knowledge',
        label: t(`${ck}.navKnowledge.label`),
        description: t(`${ck}.navKnowledge.description`),
        group: 'navigation',
        keywords: ['knowledge', '知识库', '文档', 'rag'],
        action: () => navigate('/knowledge'),
      },
      {
        id: 'nav:tasks',
        label: t(`${ck}.navTasks.label`),
        description: t(`${ck}.navTasks.description`),
        group: 'navigation',
        keywords: ['task', '任务', '桌面', '协作', 'agent'],
        action: () => navigate('/tasks'),
      },
      {
        id: 'nav:reports',
        label: t('nav.reports.label'),
        description: t('nav.reports.description'),
        group: 'navigation',
        keywords: ['report', 'reports', '报告', '运行报告', '成功率'],
        action: () => navigate('/reports'),
      },
      {
        id: 'nav:approvals',
        label: t(`${ck}.navApprovals.label`),
        description:
          pendingApprovals > 0
            ? t(`${ck}.navApprovals.pending`, { count: pendingApprovals })
            : t(`${ck}.navApprovals.description`),
        group: 'navigation',
        keywords: ['approval', 'approvals', '审批', '待审批', 'approve'],
        action: () => navigate('/approvals'),
      },
      {
        id: 'nav:audit',
        label: t('nav.audit.label'),
        description: t('nav.audit.description'),
        group: 'navigation',
        keywords: ['audit', '审计', '账本', '哈希链'],
        action: () => navigate('/audit'),
      },
      {
        id: 'nav:plans',
        label: t('nav.plans.label'),
        description: t('nav.plans.description'),
        group: 'navigation',
        keywords: ['plan', 'plans', '计划', '待办', 'goal'],
        action: () => navigate('/plans'),
      },
      {
        id: 'nav:capabilities',
        label: t('nav.capabilities.label'),
        description: t('nav.capabilities.description'),
        group: 'navigation',
        keywords: ['capability', 'capabilities', '能力包', '安装', '权限'],
        action: () => navigate('/capabilities'),
      },
      {
        id: 'nav:flows',
        label: t(`${ck}.navFlows.label`),
        description: t(`${ck}.navFlows.description`),
        group: 'navigation',
        keywords: ['flow', 'workflow', '工作流', '编排'],
        action: () => navigate('/flows'),
      },
      {
        id: 'nav:assistants',
        label: t(`${ck}.navAssistants.label`),
        description: t(`${ck}.navAssistants.description`),
        group: 'navigation',
        keywords: ['assistant', '助手', '智能体'],
        action: () => navigate('/assistants'),
      },
      {
        id: 'nav:meetings',
        label: t('meeting.nav'),
        description: t('meeting.subtitle'),
        group: 'navigation',
        keywords: ['meeting', 'meetings', '会议', '多智能体', '圆桌'],
        action: () => navigate('/meetings'),
      },
      {
        id: 'nav:journal',
        label: t('nav.journal.label'),
        description: t('nav.journal.description'),
        group: 'navigation',
        keywords: ['journal', '回顾', '日常回顾', '日记'],
        action: () => navigate('/journal'),
      },
      ...createPetCommands(t),
      {
        id: 'nav:settings',
        label: t(`${ck}.navSettings.label`),
        description: t(`${ck}.navSettings.description`),
        group: 'navigation',
        keywords: ['settings', '设置', '配置'],
        action: () => navigate('/settings'),
      },

      // ── 新建（深链接 ?new= 由页面自动打开创建表单） ──
      {
        id: 'kb:new',
        label: t(`${ck}.kbNew.label`),
        description: t(`${ck}.kbNew.description`),
        group: 'create',
        keywords: ['new', 'create', '新建', '知识库', 'kb'],
        action: () => navigate('/knowledge?new=1'),
      },
      {
        id: 'flow:new',
        label: t(`${ck}.flowNew.label`),
        description: t(`${ck}.flowNew.description`),
        group: 'create',
        keywords: ['new', 'create', '新建', '工作流', 'flow', 'workflow'],
        action: () => navigate('/flows?new=1'),
      },
      {
        id: 'assistant:new',
        label: t(`${ck}.assistantNew.label`),
        description: t(`${ck}.assistantNew.description`),
        group: 'create',
        keywords: ['new', 'create', '新建', '助手', 'assistant', 'agent'],
        action: () => navigate('/assistants?new=1'),
      },
      {
        id: 'card:new',
        label: t(`${ck}.cardNew.label`),
        description: t(`${ck}.cardNew.description`),
        group: 'create',
        keywords: ['new', 'create', '新建', '角色卡', 'card', 'persona'],
        action: () => navigate('/settings?new=card#panel-character-cards'),
      },
      {
        id: 'branch:new',
        label: t(`${ck}.branchNew.label`),
        description: t(`${ck}.branchNew.description`),
        group: 'create',
        keywords: ['new', 'create', '新建', '分支', '派生', 'branch', 'fork'],
        action: () => {
          // 保留当前会话，避免从 /chat?conversation=… 跳转时切到默认会话
          const current =
            typeof window === 'undefined'
              ? null
              : new URLSearchParams(window.location.search).get('conversation');
          const href = current
            ? `/chat?branch=new&conversation=${encodeURIComponent(current)}`
            : '/chat?branch=new';
          navigate(href);
        },
      },
  ];
}
