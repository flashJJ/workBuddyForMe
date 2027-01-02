'use client';

import * as React from 'react';
import { isTerminalOutcome, type WorkSignal } from '@wbfm/shared';
import { useWorkSignals } from './use-work-signals';

export interface WorkOverview {
  runningSignals: WorkSignal[];
  runningCount: number;
}

/** 从工作信号快照派生运行中集合：未终态信号（queued/running/waiting）计入，终态（成功/失败/取消等）不计 */
export function deriveWorkOverview(signals: WorkSignal[]): WorkOverview {
  const runningSignals = signals.filter((signal) => !isTerminalOutcome(signal.outcome));
  return { runningSignals, runningCount: runningSignals.length };
}

/** 工作台运行态概览（2027-01-02）：订阅共享工作信号 SSE，供侧栏显示运行中数量 */
export function useWorkOverview(): WorkOverview {
  const { snapshot } = useWorkSignals(true);
  return React.useMemo(() => deriveWorkOverview(snapshot?.signals ?? []), [snapshot]);
}
