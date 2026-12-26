'use client';

import * as React from 'react';
import { aggregateWorkSignals, type PetWorkView } from '@wbfm/shared';
import { isWorkBubbleVisible, type WorkBubbleMode } from '../../pet-work-bubble';
import { useWorkSignals } from '@/lib/hooks/use-work-signals';
import { useWorkAlerts } from '../../use-work-alerts';

/**
 * v7.35 M2：从 PetStage 纯搬运外迁的工作信号接线（独立于主窗页面的 SSE + 聚合视图 + 提示音）。
 */
export function usePetStageWork(settings: Parameters<typeof useWorkAlerts>[1]) {
  // v2.7：工作汇报（独立于主窗页面的 SSE）
  const workEnabled = settings?.workSignalEnabled !== false;
  const workMode = (settings?.workBubbleMode ?? 'auto') as WorkBubbleMode;
  const work = useWorkSignals(workEnabled);
  const workConnected = work.snapshot ? work.connected : true;
  const workView = React.useMemo<PetWorkView>(() => {
    const view = aggregateWorkSignals(work.snapshot?.signals ?? [], work.snapshot?.approvals ?? []);
    return workEnabled && work.snapshot && !work.connected ? { ...view, base: 'disconnected', pulse: null } : view;
  }, [work.snapshot, work.connected, workEnabled]);
  useWorkAlerts(work.snapshot, settings);
  const workVisible = isWorkBubbleVisible(workView, workMode, workEnabled, workConnected);
  return { work, workEnabled, workMode, workConnected, workView, workVisible };
}

export type PetStageWork = ReturnType<typeof usePetStageWork>;
