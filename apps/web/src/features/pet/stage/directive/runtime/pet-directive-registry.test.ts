import { describe, expect, it } from 'vitest';
import type { PetDirectiveChannel } from '@wbfm/shared/schemas';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import {
  createDirectiveActivity,
  DirectiveActivityRegistry,
} from './pet-directive-registry';
import { directiveActionIntentContext, intentsForDirectiveCommand } from './action-intents';
import { DirectiveActivityTree } from './tree/activity-tree';

function activity(requestId: string, serial: number, channels: readonly PetDirectiveChannel[] = ['body']) {
  return createDirectiveActivity({
    requestId,
    channels,
    generation: 1,
    serial,
    now: 1_000,
  });
}

describe('pet directive activity registry', () => {
  it('按通道判忙，不同通道可登记，settle 只释放自己的 claims', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(runtime);
    const body = activity('body-1', 1);
    const camera = activity('cam-1', 2, ['camera']);
    expect(registry.register(body)[0]?.accepted).toBe(true);
    expect(registry.conflict(activity('body-2', 3))?.requestId).toBe('body-1');
    expect(registry.conflict(camera)).toBeNull();
    registry.register(camera);
    expect(runtime.getSnapshot().claims).toHaveLength(2);

    registry.settle(body);
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['camera']);
    registry.settle(body);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    registry.settle(camera);
    expect(runtime.getSnapshot().claims).toHaveLength(0);
  });

  it('prop/root-local 与 script 使用同一 pet 全局资源键', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    const registry = new DirectiveActivityRegistry(runtime);
    const item = activity('move-1', 1, ['prop', 'root-local']);
    registry.register(item);
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual([
      'prop', 'root-local',
    ]);
  });

  it('root claims 保留原数量并关联子 Intent，快照不暴露 payload', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(runtime);
    const item = createDirectiveActivity({
      requestId: 'say-1', intentId: 'root-intent', activityId: 'root-activity',
      channels: ['subtitle', 'face'], generation: 2, serial: 1, now: 1_000,
    });
    item.actionIntents = intentsForDirectiveCommand(
      { kind: 'say', text: '机密台词', expression: 'joy' },
      directiveActionIntentContext(item),
    );
    registry.register(item);
    expect(runtime.getSnapshot().claims).toHaveLength(2);
    expect(runtime.getSnapshot().claims.map((claim) => claim.payload)).toEqual([
      expect.objectContaining({ intentIds: ['root-intent:step:0'] }),
      expect.objectContaining({ intentIds: ['root-intent:step:0'] }),
    ]);
    expect(registry.snapshot()[0]?.intents).toEqual([{
      intentId: 'root-intent:step:0', activityId: 'root-activity', kind: 'say',
      channels: ['subtitle', 'face'], priority: 15, interruptPolicy: 'parallel', generation: 2,
    }]);
    expect(JSON.stringify(registry.snapshot())).not.toContain('机密台词');
  });

  it('activities/recent 投影 children 状态，不增加 root 数量或 session claims', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(runtime);
    const item = createDirectiveActivity({
      requestId: 'children-1', activityId: 'root-activity',
      channels: ['body'], generation: 4, serial: 8,
    });
    registry.register(item);
    expect(registry.snapshot()).toHaveLength(1);
    expect(registry.snapshot()[0]?.children).toEqual([]);
    expect(runtime.getSnapshot().claims).toHaveLength(1);

    const tree = new DirectiveActivityTree({
      parentActivityId: item.activityId,
      rootActivityId: item.activityId,
      requestId: item.requestId,
      generation: item.generation,
    });
    item.children = tree;
    const completed = tree.registerStarted(0);
    const aborted = tree.registerStarted(1);
    tree.markSettled(completed);
    tree.abortAll('cancelled');

    const expectedIdentity = (index: number) => ({
      activityId: `root-activity:step:${index}`,
      parentActivityId: 'root-activity',
      rootActivityId: 'root-activity',
      requestId: 'children-1',
      generation: 4,
      index,
    });
    expect(registry.snapshot()).toHaveLength(1);
    expect(registry.snapshot()[0]?.children).toEqual([
      { ...expectedIdentity(0), status: 'settled', abortRequested: false },
      { ...expectedIdentity(1), status: 'started', abortRequested: true },
    ]);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    expect(registry.recent()).toEqual([]);

    item.steps.push(
      { index: 0, atMs: 0, kind: 'say', status: 'completed', at: 1_100 },
      { index: 1, atMs: 0, kind: 'say', status: 'aborted', at: 1_200, reason: 'cancelled' },
    );
    registry.recordResult(item, {
      ok: false, reason: 'cancelled', detail: '停止', status: 'aborted',
    }, 1_200);
    expect(registry.settle(item)).toBe(true);
    expect(registry.recent()).toEqual([]); // abort 已请求不代表 child Promise 已退出
    tree.markSettled(aborted);
    registry.finalize(item);

    expect(registry.snapshot()).toEqual([]);
    expect(runtime.getSnapshot().claims).toEqual([]);
    expect(registry.recent()).toHaveLength(1);
    expect(registry.recent()[0]?.children).toEqual([
      { ...expectedIdentity(0), status: 'settled', abortRequested: false },
      { ...expectedIdentity(1), status: 'settled', abortRequested: true },
    ]);
    const recent = JSON.stringify(registry.recent());
    expect(recent).not.toContain('AbortController');
    expect(recent).not.toContain('controller');
    expect(recent).not.toContain('signal');
    expect(recent).not.toContain('台词正文');
    for (const child of registry.recent()[0]?.children ?? []) {
      expect(Object.keys(child).sort()).toEqual([
        'abortRequested', 'activityId', 'generation', 'index',
        'parentActivityId', 'requestId', 'rootActivityId', 'status',
      ]);
    }
  });

  it('长 request/root intent 派生 ID 有界且稳定，不突破 80 字符', () => {
    const longRequest = `r${'x'.repeat(63)}`;
    const item = createDirectiveActivity({
      requestId: longRequest, channels: ['subtitle'], generation: 1, serial: 1,
    });
    const ctx = directiveActionIntentContext(item);
    const first = intentsForDirectiveCommand(
      { kind: 'say', text: '你好' }, ctx,
    )[0]!;
    expect(item.intentId.length).toBeLessThanOrEqual(80);
    expect(item.activityId.length).toBeLessThanOrEqual(80);
    expect(first.intentId.length).toBeLessThanOrEqual(80);
    expect(first.intentId).toBe(intentsForDirectiveCommand(
      { kind: 'say', text: '你好' }, ctx,
    )[0]!.intentId);

    const explicit = createDirectiveActivity({
      requestId: 'r2', intentId: `i${'y'.repeat(79)}`, channels: ['subtitle'],
      generation: 1, serial: 2,
    });
    const child = intentsForDirectiveCommand(
      { kind: 'say', text: '你好' }, directiveActionIntentContext(explicit),
    )[0]!;
    expect(child.intentId.length).toBeLessThanOrEqual(80);
  });

  it('recent 保存净化步骤与结果，重复 settle 不重复，最多 8 条', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(runtime);
    for (let serial = 1; serial <= 10; serial += 1) {
      const item = activity(`r-${serial}`, serial);
      item.steps.push({ index: 0, atMs: 0, kind: 'say', status: 'aborted', at: 1_100, reason: 'cancelled' });
      registry.register(item);
      registry.recordResult(item, { ok: false, reason: 'cancelled', detail: 'stop', status: 'aborted' }, 1_200);
      registry.settle(item);
      registry.settle(item);
    }
    const recent = registry.recent();
    expect(recent).toHaveLength(8);
    expect(recent.map((item) => item.requestId)).toEqual(['r-3', 'r-4', 'r-5', 'r-6', 'r-7', 'r-8', 'r-9', 'r-10']);
    expect(recent.at(-1)).toMatchObject({
      requestId: 'r-10', settled: true,
      result: { status: 'aborted', reason: 'cancelled', finishedAt: 1_200 },
      steps: [{ index: 0, kind: 'say', status: 'aborted', reason: 'cancelled' }],
    });
    expect(Object.keys(recent.at(-1) ?? {})).not.toContain('controller');
    expect(JSON.stringify(recent)).not.toContain('AbortController');
    expect(registry.snapshot()).toEqual([]);
  });

  it('提前 settle 的旧 attempt 不入 recent；晚到结果不能改写已关闭快照', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(runtime);
    const old = activity('same', 1);
    old.steps.push({ index: 0, atMs: 0, kind: 'prop', status: 'started', at: 1_000 });
    registry.register(old);
    registry.settle(old);
    expect(registry.recent()).toEqual([]);

    registry.recordResult(old, { ok: false, reason: 'cancelled', detail: 'stop', status: 'aborted' }, 1_300);
    old.steps[0]!.status = 'aborted';
    registry.finalize(old);
    expect(registry.recent()).toEqual([]); // traceDiscarded：旧 attempt 已被接管

    const current = activity('current', 2);
    current.steps.push({ index: 0, atMs: 0, kind: 'say', status: 'started', at: 1_000 });
    registry.register(current);
    registry.recordResult(current, { ok: false, reason: 'unsupported_avatar', detail: 'fail' }, 1_200);
    registry.settle(current);
    expect(registry.recent()).toEqual([]); // 仍有在途步骤
    current.steps[0]!.status = 'failed';
    registry.finalize(current);
    expect(registry.recent()).toHaveLength(1);
    current.steps[0]!.status = 'completed'; // 关闭后的迟到变化不得影响历史
    expect(registry.recent()[0]?.steps[0]?.status).toBe('failed');
  });

  it('同 requestId 新旧 serial 的 owner 不同，旧 settle 不释放新 claim', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(runtime);
    const old = activity('same', 1);
    registry.register(old);
    registry.settle(old);

    const current = activity('same', 2);
    registry.register(current);
    expect(current.owner).not.toBe(old.owner);
    // 模拟旧 Promise 迟到：old 已 settled，再次 settle 无副作用。
    expect(registry.settle(old)).toBe(false);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    expect(runtime.getSnapshot().claims[0]?.owner).toBe(current.owner);
  });
});
