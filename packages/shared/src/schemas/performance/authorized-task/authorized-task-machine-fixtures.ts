/** 授权任务反馈状态机测试夹具（从 authorized-task-machine.test.ts 外提，守 260 行预警） */
import { expect } from 'vitest';
import { applyPerformanceReport, createTaskPerformanceState } from './machine';
import type { TaskPerformanceAssociation, TaskPerformanceState } from './types';

export const ASSOC: TaskPerformanceAssociation = {
  runId: 'run-1', callId: 'call-1', intentId: 'intent-1', activityId: 'activity-1',
  targetId: 'target-1', observationGeneration: 3, generation: 2, stopEpoch: 1,
};
export const ID = { runId: 'run-1', callId: 'call-1', generation: 2, stopEpoch: 1 };
export const APPROVED = {
  type: 'authorization', trusted: true, identity: ID, decision: 'approved',
  grantRef: 'grant-real', ticketRef: 'ticket-real',
} as const;
export const COMPLETED = {
  type: 'execution-receipt', trusted: true, identity: ID, status: 'completed',
} as const;
export const VERIFIED_OK = {
  type: 'verification', trusted: true, identity: ID, ok: true, readonly: true,
} as const;

export function awaiting(): TaskPerformanceState {
  const step = applyPerformanceReport(createTaskPerformanceState(ASSOC), { type: 'pre-action-finished' });
  expect(step.outcome).toBe('applied');
  return step.state;
}
