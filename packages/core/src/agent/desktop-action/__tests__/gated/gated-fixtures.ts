import type { DesktopActionRunScope } from '../../types';

export function baseScope(overrides: Partial<DesktopActionRunScope> = {}): DesktopActionRunScope {
  return { runId: 'run-1', runGeneration: 1, stopEpoch: 1, source: 'task_loop', ...overrides };
}
