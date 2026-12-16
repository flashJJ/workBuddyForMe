import { describe, expect, it } from 'vitest';
import { createInputOperationQueue } from './input-queue';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('v7.8 Task 6 桌面输入串行队列与急停（TR-6.3）', () => {
  it('串行执行：前一个未结束前不开始下一个', async () => {
    const queue = createInputOperationQueue();
    const gate = deferred<void>();
    const order: string[] = [];
    const first = queue.enqueue(async () => {
      order.push('a-start');
      await gate.promise;
      order.push('a-end');
      return 'a';
    });
    const second = queue.enqueue(async () => {
      order.push('b');
      return 'b';
    });
    expect(order).toEqual(['a-start']);
    expect(queue.pendingCount()).toBe(2);
    gate.resolve();
    await expect(first).resolves.toBe('a');
    await expect(second).resolves.toBe('b');
    expect(order).toEqual(['a-start', 'a-end', 'b']);
    expect(queue.pendingCount()).toBe(0);
  });

  it('急停取消排队与进行中的动作：signal 置位、排队 Promise 拒绝、已发出的动作保留结果', async () => {
    const queue = createInputOperationQueue();
    const active = deferred<void>();
    let activeAborted = false;
    const running = queue.enqueue(async (signal) => {
      signal.addEventListener('abort', () => { activeAborted = true; });
      await active.promise;
      return 'sent-before-stop';
    });
    const queued1 = queue.enqueue(async () => 'never-1');
    const queued2 = queue.enqueue(async () => 'never-2');
    expect(queue.pendingCount()).toBe(3);

    const cancelled = queue.emergencyStop();
    expect(cancelled).toBe(3);
    expect(activeAborted).toBe(true);
    expect(queue.pendingCount()).toBe(1);

    await expect(queued1).rejects.toMatchObject({ name: 'AbortError', code: 'input_aborted', status: 409 });
    await expect(queued2).rejects.toMatchObject({ name: 'AbortError', code: 'input_aborted' });
    // 已发出的输入不可撤回：进行中的结果照常完成，不谎称取消
    active.resolve();
    await expect(running).resolves.toBe('sent-before-stop');
    expect(queue.pendingCount()).toBe(0);
  });

  it('急停后新任务可继续使用队列（不永久卡死）', async () => {
    const queue = createInputOperationQueue();
    const gate = deferred<void>();
    const first = queue.enqueue(async () => { await gate.promise; });
    queue.emergencyStop();
    gate.resolve();
    await first.catch(() => undefined);
    await expect(queue.enqueue(async () => 'ok')).resolves.toBe('ok');
    expect(queue.pendingCount()).toBe(0);
  });
});
