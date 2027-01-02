'use client';

import { useWorkSignalStream, type WorkSignalState } from './work-signal-stream';

export type { WorkSignalState } from './work-signal-stream';

/**
 * v2.7 工作信号订阅（桌宠、v7.41 侧栏运行态与待审批提醒共用）：2027-01-02 起改为窗口内
 * 共享单连接（见 `work-signal-stream.ts`），断线返回 connected=false 并自动重连。
 */
export function useWorkSignals(enabled: boolean): WorkSignalState {
  return useWorkSignalStream(enabled);
}
