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
