import { describe, expect, it, vi } from 'vitest';
import {
  buildUnreadPrompt,
  createDesktopModeController,
  createDesktopModeState,
  isCompanionTaskUpdateBlocked,
  mergeUnread,
  requestDesktopControl,
  sanitizeDesktopMode,
  transitionDesktopMode,
  type DesktopModeTask,
  type DesktopModeTaskRunnerPort,
} from '../index';

const NOW = Date.parse('2026-12-26T10:00:00.000Z');

function task(patch: Partial<DesktopModeTask> & { id: string }): DesktopModeTask {
  return { status: 'paused', createdAt: NOW, ...patch };
}

describe('v7.39 三模式状态机（候选 30）', () => {
  it('默认 background；非法值回落 background；同模式切换无副作用', () => {
    expect(sanitizeDesktopMode('control')).toBe('control');
    expect(sanitizeDesktopMode('bogus')).toBe('background');
    expect(sanitizeDesktopMode(undefined)).toBe('background');
    expect(createDesktopModeState().mode).toBe('background');
    expect(createDesktopModeState('companion').mode).toBe('companion');
    const state = createDesktopModeState('background');
    const same = transitionDesktopMode(state, 'background', [task({ id: 't1', status: 'running' })]);
    expect(same).toMatchObject({ changed: false, paused: [], resumed: null, manual: [] });
    expect(same.state).toBe(state);
  });

  it('切出 control：活跃（running/queued/waiting）任务全部暂停并记录让出顺序，已暂停/终态不动', () => {
    const state = createDesktopModeState('control');
    const tasks = [
      task({ id: 'late', status: 'running', createdAt: NOW + 20 }),
      task({ id: 'early', status: 'queued', createdAt: NOW + 10 }),
      task({ id: 'waiting', status: 'waiting', createdAt: NOW + 30 }),
      task({ id: 'paused', status: 'paused', createdAt: NOW + 5 }),
      task({ id: 'done', status: 'completed', createdAt: NOW }),
    ];
    const result = transitionDesktopMode(state, 'companion', tasks);
    expect(result.changed).toBe(true);
    expect(result.state.mode).toBe('companion');
    expect(result.paused).toEqual(['early', 'late', 'waiting']);
    expect(result.state.pausedByControl).toEqual(['early', 'late', 'waiting']);
    expect(result.state.pendingControlRequest).toBeNull();
    expect(result.resumed).toBeNull();
  });

  it('切入 control：只恢复最早被让出的一项，其余进 manual；显式任务优先', () => {
    const released = {
      ...createDesktopModeState('background'),
      pausedByControl: ['a', 'b', 'c'],
    };
    const tasks = [
      task({ id: 'c', createdAt: NOW + 30 }),
      task({ id: 'a', createdAt: NOW + 10 }),
      task({ id: 'b', createdAt: NOW + 20 }),
    ];
    const first = transitionDesktopMode(released, 'control', tasks);
    expect(first.resumed).toBe('a');
    expect(first.manual).toEqual(['b', 'c']);
    expect(first.state.pausedByControl).toEqual([]);
    expect(first.state.mode).toBe('control');

    const picked = transitionDesktopMode(released, 'control', tasks, { taskId: 'b' });
    expect(picked.resumed).toBe('b');
    expect(picked.manual).toEqual(['a', 'c']);

    const failed = transitionDesktopMode(released, 'control', [
      ...tasks,
      task({ id: 'f', status: 'failed', createdAt: NOW + 40 }),
    ], { taskId: 'f' });
    expect(failed.resumed).toBe('f');

    const noResume = transitionDesktopMode(released, 'control', tasks, { resume: false });
    expect(noResume.resumed).toBeNull();
    expect(noResume.manual).toEqual([]);
    expect(noResume.state.pausedByControl).toEqual(['a', 'b', 'c']);
  });

  it('请求接管只在 background 生效且不切模式；切入 control 优先恢复请求的任务', () => {
    const base = createDesktopModeState('background');
    const requested = requestDesktopControl(base, 'run-9', NOW);
    expect(requested.accepted).toBe(true);
    expect(requested.state.mode).toBe('background');
    expect(requested.state.pendingControlRequest).toEqual({ taskId: 'run-9', at: NOW });

    const tasks = [task({ id: 'a', createdAt: NOW + 10 }), task({ id: 'run-9', createdAt: NOW + 20 })];
    const released = { ...requested.state, pausedByControl: ['a', 'run-9'] };
    const entered = transitionDesktopMode(released, 'control', tasks);
    expect(entered.resumed).toBe('run-9');
    expect(entered.manual).toEqual(['a']);
    expect(entered.state.pendingControlRequest).toBeNull();

    expect(requestDesktopControl(createDesktopModeState('control'), 'x', NOW)).toMatchObject({
      accepted: false,
      reason: 'already_control',
    });
    expect(requestDesktopControl(createDesktopModeState('companion'), 'x', NOW)).toMatchObject({
      accepted: false,
      reason: 'companion_readonly',
    });
  });

  it('companion 不更新电脑任务；mergeUnread 只保留最新 N 条并可合并上下文', () => {
    expect(isCompanionTaskUpdateBlocked('companion', { agentMode: 'computer' })).toBe(true);
    expect(isCompanionTaskUpdateBlocked('companion', {})).toBe(true);
    expect(isCompanionTaskUpdateBlocked('companion', { agentMode: 'chat' })).toBe(false);
    expect(isCompanionTaskUpdateBlocked('background', { agentMode: 'computer' })).toBe(false);

    let list: string[] = [];
    for (let i = 1; i <= 8; i += 1) list = mergeUnread(list, `话${i}`);
    expect(list).toEqual(['话3', '话4', '话5', '话6', '话7', '话8']);
    expect(mergeUnread(['a', 'b'], 'c', 2)).toEqual(['b', 'c']);
    expect(buildUnreadPrompt([{ text: '一' }, { text: '二' }, { text: '三' }])).toBe(
      '先前未确认送达的话（仅作上下文）：\n一\n二\n最新要求：\n三',
    );
    expect(buildUnreadPrompt([{ text: '只有一条' }])).toBe('只有一条');
  });

  it('控制器：按 runId 暂停/恢复、切出再切入只恢复最早一项、companion 拒绝更新', () => {
    const runs = [
      { id: 'r1', status: 'running', createdAt: '2026-12-26T09:59:00.000Z' },
      { id: 'r2', status: 'running', createdAt: '2026-12-26T10:00:00.000Z' },
    ];
    const pause = vi.fn((id: string) => {
      const run = runs.find((item) => item.id === id);
      if (!run) return false;
      run.status = 'paused';
      return true;
    });
    const resume = vi.fn((id: string) => {
      const run = runs.find((item) => item.id === id);
      if (!run) return false;
      run.status = 'running';
      return true;
    });
    const port: DesktopModeTaskRunnerPort = {
      listActiveRuns: () => runs,
      pause,
      resume,
    };
    const controller = createDesktopModeController({ taskRunner: port, initialMode: 'control' });
    expect(controller.getMode()).toBe('control');

    const out = controller.setMode('background');
    expect(out).toMatchObject({ mode: 'background', changed: true, paused: ['r1', 'r2'], resumed: null });
    expect(pause.mock.calls.map((c) => c[0])).toEqual(['r1', 'r2']);
    expect(controller.canUpdateTask({ agentMode: 'computer' })).toBe(true);

    const back = controller.setMode('control');
    expect(back.resumed).toBe('r1');
    expect(back.manual).toEqual(['r2']);
    expect(resume.mock.calls.map((c) => c[0])).toEqual(['r1']);
    expect(runs.map((item) => item.status)).toEqual(['running', 'paused']);

    controller.setMode('companion');
    expect(controller.canUpdateTask({ agentMode: 'computer' })).toBe(false);
    expect(controller.canUpdateTask({ agentMode: 'chat' })).toBe(true);
    expect(controller.requestControl()).toMatchObject({ accepted: false, reason: 'companion_readonly' });
  });
});
