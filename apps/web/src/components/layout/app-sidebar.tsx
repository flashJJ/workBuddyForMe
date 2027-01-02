'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Boxes, ChevronDown, ChevronRight, PawPrint } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/use-i18n';
import { getPetBridge } from '@/features/pet/bridge';
import { useCapabilityReadiness } from '@/features/capability-center';
import { usePendingApprovals } from '@/lib/hooks/use-pending-approvals';
import { useWorkOverview } from '@/lib/hooks/use-work-overview';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { DemoModeBadge } from './demo-mode-badge';
import { WorkbenchFailedList } from './workbench/workbench-failed-list';
import { WorkbenchRunningList } from './workbench/workbench-running-list';
import {
  PRIMARY_NAV_ITEMS,
  WORKBENCH_NAV_ITEMS,
  WORKBENCH_NAV_STORAGE_KEY,
  type NavItem,
} from './nav-config';

/** 应用侧边栏：品牌区 + 4 主入口 + 可折叠工作台分组 + 桌宠入口（桌面端）+ 主题切换 */
export function AppSidebar() {
  const pathname = usePathname();
  const { t } = useI18n();
  // 仅桌面端注入 pet 桥；首帧按 Web 处理，挂载后再显示入口
  const [petReady, setPetReady] = React.useState(false);
  const [workbenchOpen, setWorkbenchOpen] = React.useState(false);
  const { data: readiness } = useCapabilityReadiness();
  const { count: pendingApprovalCount } = usePendingApprovals();
  const { runningCount, runningSignals, attentionCount, failedCount, failedSignals } =
    useWorkOverview();
  const approvalBadgeText = pendingApprovalCount > 99 ? '99+' : String(pendingApprovalCount);
  const workbenchDescribedBy =
    [
      !workbenchOpen && pendingApprovalCount > 0 && 'sidebar-pending-approvals-desc',
      runningCount > 0 && 'sidebar-workbench-running-desc',
      attentionCount > 0 && 'sidebar-workbench-attention-desc',
      failedCount > 0 && 'sidebar-workbench-failure-desc',
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  const workbenchTitle = [
    t('nav.workbench'),
    runningCount > 0 ? t('nav.workbenchRunning', { count: runningCount }) : null,
    attentionCount > 0 ? t('nav.workbenchNeedsInput', { count: attentionCount }) : null,
    failedCount > 0 ? t('nav.workbenchFailed', { count: failedCount }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  React.useEffect(() => {
    setPetReady(Boolean(getPetBridge()));
  }, []);

  // 默认折叠；workbench 包已应用时默认展开，用户手动开合后以本地记忆为准
  React.useEffect(() => {
    try {
      const stored = window.localStorage.getItem(WORKBENCH_NAV_STORAGE_KEY);
      if (stored === '1') setWorkbenchOpen(true);
      else if (stored === '0') setWorkbenchOpen(false);
      else if (readiness?.appliedPacks?.applied?.workbench) setWorkbenchOpen(true);
    } catch {
      // localStorage 不可用时保持折叠
    }
  }, [readiness]);

  const toggleWorkbench = () => {
    setWorkbenchOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(WORKBENCH_NAV_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // 忽略写入失败
      }
      return next;
    });
  };

  const renderItem = (item: NavItem) => {
    const active = pathname.startsWith(item.href);
    const Icon = item.icon;
    const approvalCount = item.href === '/approvals' ? pendingApprovalCount : 0;
    const label = t(item.labelKey);
    const pendingLabel =
      approvalCount > 0 ? t('nav.approvals.pendingAria', { count: approvalCount }) : undefined;
    const pendingText =
      approvalCount > 0 ? t('nav.approvals.pending', { count: approvalCount }) : undefined;
    return (
      <Link
        key={item.href}
        href={item.href}
        title={pendingText ? `${label} · ${pendingText}` : label}
        aria-describedby={pendingLabel ? 'sidebar-pending-approvals-desc' : undefined}
        draggable={false}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex items-center justify-center gap-3 rounded-md px-2 py-2 text-sm font-medium transition-colors md:justify-start md:px-3',
          active
            ? 'bg-primary text-primary-foreground'
            : 'text-foreground/80 hover:bg-accent hover:text-accent-foreground',
        )}
      >
        {approvalCount > 0 ? (
          <span className="relative shrink-0">
            <Icon className="h-4 w-4" />
            <span
              data-testid="sidebar-approvals-badge"
              aria-hidden="true"
              className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-destructive-foreground"
            >
              {approvalBadgeText}
            </span>
          </span>
        ) : (
          <Icon className="h-4 w-4 shrink-0" />
        )}
        <span className="hidden md:inline">{label}</span>
      </Link>
    );
  };

  return (
    <aside
      className="app-glass-surface flex h-full w-14 shrink-0 flex-col border-r bg-ui-card md:w-56"
      data-testid="app-sidebar"
    >
      <div className="px-2 py-4 md:px-5">
        <p className="hidden text-base font-semibold tracking-tight md:block">{t('common.appName')}</p>
        <p className="hidden text-xs text-muted-foreground md:block">{t('common.brandTagline')}</p>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-2 md:px-3" aria-label={t('nav.mainNav')}>
        {pendingApprovalCount > 0 && (
          <span id="sidebar-pending-approvals-desc" className="sr-only">
            {t('nav.approvals.pendingAria', { count: pendingApprovalCount })}
          </span>
        )}
        {runningCount > 0 && (
          <span
            id="sidebar-workbench-running-desc"
            data-testid="sidebar-workbench-running-desc"
            className="sr-only"
          >
            {t('nav.workbenchRunningAria', { count: runningCount })}
          </span>
        )}
        {attentionCount > 0 && (
          <span
            id="sidebar-workbench-attention-desc"
            data-testid="sidebar-workbench-attention-desc"
            className="sr-only"
          >
            {t('nav.workbenchAttentionAria', { count: attentionCount })}
          </span>
        )}
        {failedCount > 0 && (
          <span
            id="sidebar-workbench-failure-desc"
            data-testid="sidebar-workbench-failure-desc"
            className="sr-only"
          >
            {t('nav.workbenchFailureAria', { count: failedCount })}
          </span>
        )}
        {PRIMARY_NAV_ITEMS.map(renderItem)}

        <button
          type="button"
          onClick={toggleWorkbench}
          aria-expanded={workbenchOpen}
          aria-label={t(workbenchOpen ? 'nav.workbenchCollapse' : 'nav.workbenchExpand')}
          aria-describedby={workbenchDescribedBy}
          title={workbenchTitle}
          data-testid="sidebar-workbench-toggle"
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-md px-2 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:justify-between md:px-3"
        >
          <span className="flex items-center gap-2">
            <Boxes className="h-4 w-4 shrink-0" />
            <span className="hidden md:inline">{t('nav.workbench')}</span>
          </span>
          {workbenchOpen ? (
            <ChevronDown className="hidden h-3.5 w-3.5 md:block" />
          ) : (
            <ChevronRight className="hidden h-3.5 w-3.5 md:block" />
          )}
          {!workbenchOpen && pendingApprovalCount > 0 && (
            <span
              data-testid="sidebar-workbench-badge"
              aria-hidden="true"
              className="flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-destructive-foreground"
            >
              {approvalBadgeText}
            </span>
          )}
          {runningCount > 0 && (
            <span
              data-testid="sidebar-workbench-running"
              aria-hidden="true"
              data-attention={attentionCount > 0 ? 'input' : undefined}
              className={cn(
                'flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none',
                attentionCount > 0
                  ? 'bg-warning-background text-warning'
                  : 'bg-primary/15 text-primary',
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 animate-pulse rounded-full',
                  attentionCount > 0 ? 'bg-warning' : 'bg-primary',
                )}
              />
              {runningCount}
            </span>
          )}
        </button>
        {workbenchOpen && (
          <div className="space-y-1" data-testid="sidebar-workbench-group">
            {runningSignals.length > 0 && <WorkbenchRunningList signals={runningSignals} />}
            {failedSignals.length > 0 && <WorkbenchFailedList signals={failedSignals} />}
            {WORKBENCH_NAV_ITEMS.map(renderItem)}
          </div>
        )}
      </nav>
      <div className="flex flex-col items-center gap-2 px-2 py-4 text-xs text-muted-foreground md:flex-row md:justify-between md:px-5">
        <span className="hidden md:inline">v{process.env.NEXT_PUBLIC_APP_VERSION}</span>
        <div className="flex items-center gap-1">
          {petReady ? (
            <button
              type="button"
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title={t('nav.pet.label')}
              aria-label={t('nav.pet.label')}
              data-testid="sidebar-pet-entry"
              onClick={() => void getPetBridge()?.open()}
            >
              <PawPrint className="h-4 w-4" />
            </button>
          ) : null}
          <DemoModeBadge />
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}
