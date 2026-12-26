import { describe, expect, it } from 'vitest';
import type { TaskStepView } from '@wbfm/shared/schemas';
import {
  collectTaskEvidence,
  resolveTaskKind,
  resolveTaskOutcomeKind,
} from './task-evidence';

function step(overrides: Partial<TaskStepView> & { kind: TaskStepView['kind']; stepIndex: number }): TaskStepView {
  return {
    id: `s-${overrides.stepIndex}`,
    runId: 'r1',
    toolName: null,
    reason: '',
    argsJson: '',
    resultJson: '',
    screenshotPath: '',
    status: 'completed',
    error: '',
    durationMs: 0,
    createdAt: '2026-12-26T00:00:00.000Z',
    ...overrides,
  };
}

describe('collectTaskEvidence（v7.36）', () => {
  it('只统计边界后的成功 action 步，去重保序并截断工具名', () => {
    const steps: TaskStepView[] = [
      step({ kind: 'action', stepIndex: 2, toolName: 'before', status: 'completed' }),
      step({ kind: 'action', stepIndex: 3, toolName: 't1', status: 'completed', argsJson: '{"secret":"x"}' }),
      step({ kind: 'action', stepIndex: 4, toolName: 't1', status: 'completed' }),
      step({ kind: 'action', stepIndex: 5, toolName: 't2', status: 'failed' }),
      step({ kind: 'action', stepIndex: 6, toolName: 't3', status: 'running' }),
      step({ kind: 'observe', stepIndex: 7, toolName: 'screen_snapshot', status: 'completed' }),
      step({ kind: 'final', stepIndex: 8, status: 'completed' }),
      step({ kind: 'action', stepIndex: 9, toolName: 't2', status: 'completed' }),
      step({ kind: 'action', stepIndex: 10, toolName: 'screen_snapshot', status: 'completed' }),
      step({ kind: 'action', stepIndex: 11, toolName: 't3', status: 'completed' }),
      step({ kind: 'action', stepIndex: 12, toolName: 't4', status: 'completed' }),
      step({ kind: 'action', stepIndex: 13, toolName: 't5', status: 'completed' }),
      step({ kind: 'action', stepIndex: 14, toolName: 't6', status: 'completed' }),
    ];
    const summary = collectTaskEvidence(steps, { boundaryStepIndex: 2, observeToolName: 'screen_snapshot' });
    expect(summary).toEqual({
      boundaryStepIndex: 2,
      successfulActionCount: 7,
      successfulTools: ['t1', 't2', 't3', 't4', 't5'],
      lastSuccessfulTool: 't6',
      lastSuccessfulStepIndex: 14,
      hasActionEvidence: true,
    });
    expect(JSON.stringify(summary)).not.toContain('secret');
  });

  it('边界前成功动作不计入；缺省边界为 0', () => {
    const steps = [step({ kind: 'action', stepIndex: 2, toolName: 'window_list', status: 'completed' })];
    expect(collectTaskEvidence(steps, { boundaryStepIndex: 2 }).hasActionEvidence).toBe(false);
    expect(collectTaskEvidence(steps).hasActionEvidence).toBe(true);
  });
});

describe('resolveTaskKind / resolveTaskOutcomeKind（v7.36）', () => {
  const isReadOnlyTool = (name: string) => name === 'window_list' || name === 'knowledge_search';

  it('显式 taskKind 优先', () => {
    expect(resolveTaskKind({ explicit: 'qa', allowedTools: ['mouse_click'], isReadOnlyTool })).toBe('qa');
    expect(resolveTaskKind({ explicit: 'execution', allowedTools: ['window_list'], observeMode: 'tool', isReadOnlyTool })).toBe('execution');
  });

  it('白名单推导：非只读→execution；只读+tool→qa；只读+screen/空白名单→unknown', () => {
    expect(resolveTaskKind({ allowedTools: ['window_list', 'mouse_click'], isReadOnlyTool })).toBe('execution');
    expect(resolveTaskKind({ allowedTools: ['window_list'], observeMode: 'tool', isReadOnlyTool })).toBe('qa');
    expect(resolveTaskKind({ allowedTools: ['window_list'], observeMode: 'screen', isReadOnlyTool })).toBe('unknown');
    expect(resolveTaskKind({ allowedTools: [], observeMode: 'tool', isReadOnlyTool })).toBe('unknown');
  });

  it('结果类型：执行类无证据→answered；有证据→executed；qa→qa；unknown 无证据保守返回 null', () => {
    const empty = collectTaskEvidence([]);
    const withAction = collectTaskEvidence([step({ kind: 'action', stepIndex: 2, toolName: 'window_list' })]);
    expect(resolveTaskOutcomeKind('execution', empty)).toBe('answered');
    expect(resolveTaskOutcomeKind('execution', withAction)).toBe('executed');
    expect(resolveTaskOutcomeKind('qa', empty)).toBe('qa');
    expect(resolveTaskOutcomeKind('unknown', empty)).toBeNull();
    expect(resolveTaskOutcomeKind('unknown', withAction)).toBe('executed');
  });
});
