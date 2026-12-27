import { describe, expect, it, vi } from 'vitest';
import type { SceneContextSnapshotPayload } from '@wbfm/shared/schemas';
import { compileTaskCapabilityView, createTaskSnapshotWriter } from './task-launcher';

const BASELINE_BUILTINS = [
  'screen_snapshot', 'mouse_move', 'mouse_click', 'mouse_scroll', 'keyboard_type', 'keyboard_press',
  'window_list', 'window_focus', 'app_launch', 'uia_list', 'browser_open', 'browser_read',
  'browser_snapshot', 'browser_observe', 'browser_click', 'browser_type', 'browser_close',
  'desktop_observe',
];

function stats(truncated: boolean, promptTokens = 100): SceneContextSnapshotPayload {
  return {
    scene: 'task_step',
    role: 'executor',
    contextWindow: 4096,
    usableWindow: 3686,
    reserveTokens: 614,
    budgetTokens: 3008,
    promptTokens,
    truncatedMessages: truncated ? 1 : 0,
    droppedMessages: 0,
    truncated,
  };
}

describe('createTaskSnapshotWriter（v4.9 任务快照节流）', () => {
  it('首条必写，未截断的后续决策不写', () => {
    const record = vi.fn();
    const write = createTaskSnapshotWriter(record);
    write(stats(false));
    write(stats(false, 200));
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]![0].scene).toBe('task_step');
  });

  it('截断由 false 变 true 时补写，持续截断不重复写', () => {
    const record = vi.fn();
    const write = createTaskSnapshotWriter(record);
    write(stats(false));
    write(stats(true, 300));
    write(stats(true, 400));
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[1]![0].truncated).toBe(true);
  });

  it('截断恢复后再次截断会重新补写', () => {
    const record = vi.fn();
    const write = createTaskSnapshotWriter(record);
    write(stats(false));
    write(stats(true));
    write(stats(false));
    write(stats(true));
    expect(record).toHaveBeenCalledTimes(3);
  });
});

describe('v7.36-22 任务能力视图编译', () => {
  it('任务白名单输出与旧基线一致（助手 enabledTools ∪ 内置桌面能力，去重保序）', () => {
    const source = {
      id: 'asst-1',
      enabledTools: ['knowledge_search', 'screen_snapshot'],
      knowledgeBaseIds: ['kb-1'],
      memoryEnabled: true,
      systemPrompt: 'SECRET-PROMPT',
    };
    const view = compileTaskCapabilityView(source, 'confirm_each');
    expect(view.allowedTools).toEqual(['knowledge_search', ...BASELINE_BUILTINS]);
    expect(view.sourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(view.sourceFingerprint).not.toContain('SECRET');
  });

  it('展示切换不改任务能力与指纹；编译后改助手配置不影响已冻结视图', () => {
    const source = {
      id: 'asst-1',
      enabledTools: ['current_time'],
      memoryEnabled: false,
      emoji: '🙂',
      systemPrompt: 'SECRET-A',
      cardId: 'c1',
    };
    const frozen = compileTaskCapabilityView(source, 'confirm_each');
    const frozenSnapshot = {
      tools: [...frozen.allowedTools],
      fingerprint: frozen.sourceFingerprint,
    };
    const displayedSource = {
      ...source,
      emoji: '🎭',
      systemPrompt: 'SECRET-B',
      cardId: 'c2',
      temperature: 1.5,
    };
    const displayed = compileTaskCapabilityView(displayedSource, 'confirm_each');
    expect(displayed.allowedTools).toEqual(frozenSnapshot.tools);
    expect(displayed.sourceFingerprint).toBe(frozenSnapshot.fingerprint);

    // 运行中助手配置被修改：冻结视图不变；重新编译才会按新配置变化
    source.enabledTools.push('web_search');
    expect(frozen.allowedTools).toEqual(frozenSnapshot.tools);
    expect(frozen.sourceFingerprint).toBe(frozenSnapshot.fingerprint);
    const recompiled = compileTaskCapabilityView(source, 'confirm_each');
    expect(recompiled.allowedTools).toContain('web_search');
    expect(recompiled.sourceFingerprint).not.toBe(frozenSnapshot.fingerprint);
  });
});
