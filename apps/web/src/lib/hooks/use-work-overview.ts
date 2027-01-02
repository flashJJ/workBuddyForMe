'use client';

import * as React from 'react';
import { isTerminalOutcome, type WorkSignal } from '@wbfm/shared';
import { useWorkSignals } from './use-work-signals';

export interface WorkOverview {
  runningSignals: WorkSignal[];
  runningCount: number;
}

const updatedAtMs = (signal: WorkSignal): number => {
  const parsed = Date.parse(signal.updatedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
};

/**
 * 从工作信号快照派生运行中集合：未终态信号（queued/running/waiting）计入，终态（成功/失败/取消等）不计；
 * 需输入（attention=input）优先，其次按最近更新倒序，供侧栏展开列表展示。
 */
export function deriveWorkOverview(signals: WorkSignal[]): WorkOverview {
  const runningSignals = signals
    .filter((signal) => !isTerminalOutcome(signal.outcome))
    .sort((a, b) => {
      const attention = Number(b.attention === 'input') - Number(a.attention === 'input');
      if (attention !== 0) return attention;
      return updatedAtMs(b) - updatedAtMs(a);
    });
  return { runningSignals, runningCount: runningSignals.length };
}

/** 工作台运行态概览（2027-01-02）：订阅共享工作信号 SSE，供侧栏显示运行中数量 */
export function useWorkOverview(): WorkOverview {
  const { snapshot } = useWorkSignals(true);
  return React.useMemo(() => deriveWorkOverview(snapshot?.signals ?? []), [snapshot]);
}
