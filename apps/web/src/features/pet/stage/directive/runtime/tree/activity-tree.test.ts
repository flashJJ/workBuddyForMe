import { describe, expect, it, vi } from 'vitest';
import { DirectiveActivityTree } from './activity-tree';

function createTree(onIdle?: () => void) {
  return new DirectiveActivityTree({
    parentActivityId: 'pet-activity:root',
    requestId: 'root-request',
    generation: 3,
    onIdle,
  });
}

describe('directive child activity tree', () => {
  it('registerStarted 派生独立 child activity 与 parent/root 关联，重复注册幂等', () => {
    const tree = createTree();
    const first = tree.registerStarted(0);
    const again = tree.registerStarted(0);

    expect(again).toEqual(first);
    expect(again.signal).toBe(first.signal);
    expect(first).toMatchObject({
      activityId: 'pet-activity:root:step:0',
      parentActivityId: 'pet-activity:root',
      rootActivityId: 'pet-activity:root',
      requestId: 'root-request',
      generation: 3,
      index: 0,
    });
    expect(first.activityId).not.toContain('pet-intent:');
    expect(first.signal.aborted).toBe(false);
    expect(tree.openCount).toBe(1);
    expect(tree.snapshot()).toEqual([expect.objectContaining({
      index: 0, status: 'started', abortRequested: false,
    })]);
  });

  it('两个并发在途步骤都收到父取消；重复 abort 不重复传播', () => {
    const tree = createTree();
    const zero = tree.registerStarted(0);
    const one = tree.registerStarted(1);
    const zeroAbort = vi.fn();
    const oneAbort = vi.fn();
    zero.signal.addEventListener('abort', zeroAbort);
    one.signal.addEventListener('abort', oneAbort);

    expect(tree.abortAll('cancelled')).toBe(2);
    expect(zero.signal.aborted).toBe(true);
    expect(one.signal.aborted).toBe(true);
    expect(zero.signal.reason).toBe('cancelled');
    expect(one.signal.reason).toBe('cancelled');
    expect(tree.abortAll('quiet')).toBe(0);
    expect(zeroAbort).toHaveBeenCalledTimes(1);
    expect(oneAbort).toHaveBeenCalledTimes(1);
    expect(tree.openCount).toBe(2); // 收到 abort 不等于 Promise 已退出
    expect(tree.snapshot().map((item) => item.abortRequested)).toEqual([true, true]);
  });

  it('已完成 child 不被父取消改写，只中止剩余在途 child', () => {
    const tree = createTree();
    const completed = tree.registerStarted(0);
    const running = tree.registerStarted(1);

    expect(tree.markSettled(completed)).toBe(true);
    expect(tree.markSettled(0)).toBe(false);
    expect(tree.abortAll('dnd')).toBe(1);
    expect(completed.signal.aborted).toBe(false);
    expect(running.signal.aborted).toBe(true);
    expect(tree.snapshot()).toEqual([
      expect.objectContaining({ index: 0, status: 'settled', abortRequested: false }),
      expect.objectContaining({ index: 1, status: 'started', abortRequested: true }),
    ]);
    expect(tree.openCount).toBe(1);
  });

  it('一个先完成、一个晚退出：全部 settle 后只 idle 一次，重复 settle/abort 幂等', () => {
    const onIdle = vi.fn();
    const tree = createTree(onIdle);
    const first = tree.registerStarted(0);
    const late = tree.registerStarted(1);

    tree.markSettled(first);
    expect(tree.openCount).toBe(1);
    expect(onIdle).not.toHaveBeenCalled();
    tree.abortAll('cancelled');
    expect(onIdle).not.toHaveBeenCalled();

    expect(tree.markSettled(late)).toBe(true);
    expect(tree.openCount).toBe(0);
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(tree.markSettled(late)).toBe(false);
    expect(tree.markSettled(1, late.generation)).toBe(false);
    expect(tree.abortAll('cancelled')).toBe(0);
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(tree.snapshot().every((item) => item.status === 'settled')).toBe(true);
  });

  it('父 AbortSignal 与 handle.abort 都能传播，且父 signal 已中止时新 child 立即取消', () => {
    const parent = new AbortController();
    const tree = new DirectiveActivityTree({
      parentActivityId: 'parent', requestId: 'r', generation: 1, parentSignal: parent.signal,
    });
    const first = tree.registerStarted(0);
    parent.abort('quiet');
    expect(first.signal.aborted).toBe(true);
    expect(first.signal.reason).toBe('quiet');

    const late = tree.registerStarted(1);
    expect(late.signal.aborted).toBe(true);
    expect(late.signal.reason).toBe('quiet');
    expect(tree.abortAll('cancelled')).toBe(0);
  });

  it('旧 child 的迟到 settle 不影响随后启动的新 index', () => {
    const tree = createTree();
    const stale = tree.registerStarted(0);
    expect(tree.markSettled(stale)).toBe(true);
    const current = tree.registerStarted(1);

    expect(tree.markSettled(stale)).toBe(false);
    expect(tree.markSettled(0)).toBe(false);
    expect(current.signal.aborted).toBe(false);
    expect(tree.openCount).toBe(1);
    expect(tree.snapshot().map((item) => item.status)).toEqual(['settled', 'started']);
  });

  it('迟到 settle 不能终结新 generation；旧 index/generation 均被拒绝', () => {
    const onIdle = vi.fn();
    const tree = createTree(onIdle);
    const stale = tree.registerStarted(0);
    expect(tree.beginGeneration()).toBe(4);

    const current = tree.registerStarted(0);
    const other = tree.registerStarted(1);
    expect(tree.markSettled(stale)).toBe(false);
    expect(tree.markSettled(stale.index, stale.generation)).toBe(false);
    expect(tree.markSettled(0, 3)).toBe(false);
    expect(tree.openCount).toBe(2);
    expect(tree.snapshot().map((item) => item.generation)).toEqual([4, 4]);

    expect(tree.markSettled(current)).toBe(true);
    expect(tree.openCount).toBe(1);
    expect(onIdle).not.toHaveBeenCalled();
    expect(tree.markSettled(other)).toBe(true);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('snapshot 不暴露 signal/controller，只保留安全关联与状态', () => {
    const tree = createTree();
    tree.registerStarted(2);
    const snapshot = tree.snapshot();
    expect(Object.keys(snapshot[0] ?? {}).sort()).toEqual([
      'abortRequested', 'activityId', 'generation', 'index',
      'parentActivityId', 'requestId', 'rootActivityId', 'status',
    ]);
    expect(JSON.stringify(snapshot)).not.toContain('AbortController');
    expect(JSON.stringify(snapshot)).not.toContain('signal');
  });
});
