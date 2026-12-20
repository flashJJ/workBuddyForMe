/**
 * v7.71 U5-1：结果表达 outcome 的服务端派生器。
 * 结果只能由可信状态解析，不得由调用方/模型/演出提交直接指定。
 */
import {
  isTaskPerformanceTerminal,
  type TaskPerformanceState,
  type TaskPerformanceTerminal,
} from './types';

export function resolveTaskPerformanceOutcome(
  state: TaskPerformanceState,
): TaskPerformanceTerminal | null {
  if (!state || typeof state !== 'object') return null;
  if (isTaskPerformanceTerminal(state.stage)) return state.stage;
  if (state.stage !== 'result-expression') return null;
  if (state.resolution !== 'pending') return state.resolution;
  return state.execution === 'completed' && state.verification === 'passed' ? 'completed' : 'failed';
}

/** P2-1：终态 `outcome-unknown` 与回执/可信事件 `outcome_unknown` 的单一命名映射。 */
export const TASK_PERFORMANCE_OUTCOME_WIRE_MAP = Object.freeze({
  completed: 'completed',
  cancelled: 'cancelled',
  denied: 'denied',
  expired: 'expired',
  failed: 'failed',
  'outcome-unknown': 'outcome_unknown',
} as const);

export type TaskPerformanceOutcomeWire =
  (typeof TASK_PERFORMANCE_OUTCOME_WIRE_MAP)[keyof typeof TASK_PERFORMANCE_OUTCOME_WIRE_MAP];

export function toTaskPerformanceOutcomeWire(
  outcome: TaskPerformanceTerminal,
): TaskPerformanceOutcomeWire {
  return TASK_PERFORMANCE_OUTCOME_WIRE_MAP[outcome];
}
