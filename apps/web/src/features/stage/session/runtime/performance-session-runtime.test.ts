import { describe, expect, it, vi } from 'vitest';
import { createPerformanceSessionRuntime } from './performance-session-runtime';
import { performanceSession } from '../performance-session';
import { bindSessionWriters, resetSessionWriters } from '../session-writers';

const propIntent = (id: string, owner = 'script') => ({
  id, owner, channel: 'prop' as const, key: `prop:${id}`, at: 0,
});

describe('performance session runtime scopes', () => {
  it('两个 scope 的 claims、writers 和 cleanup 互不影响', () => {
    const stage = createPerformanceSessionRuntime({ scope: 'stage' });
    const pet = createPerformanceSessionRuntime({ scope: 'pet' });
    const stageWrite = vi.fn();
    const petWrite = vi.fn();
    const stageCleanup = vi.fn();
    const petCleanup = vi.fn();
    stage.bind({ prop: stageWrite, cleanup: stageCleanup });
    pet.bind({ prop: petWrite, cleanup: petCleanup });

    stage.submit(propIntent('chair'));
    expect(stageWrite).toHaveBeenCalledTimes(1);
    expect(petWrite).not.toHaveBeenCalled();
    expect(stage.getSnapshot().claims).toHaveLength(1);
    expect(pet.getSnapshot().claims).toHaveLength(0);

    pet.end('replay');
    expect(petCleanup).toHaveBeenCalledWith('replay');
    expect(stageCleanup).not.toHaveBeenCalled();
    expect(stage.getSnapshot().claims).toHaveLength(1);
  });

  it('reset 只清自己的状态；resetWriters=true 才清自己的 writer 栈', () => {
    const a = createPerformanceSessionRuntime({ scope: 'a' });
    const b = createPerformanceSessionRuntime({ scope: 'b', resetWriters: true });
    const aWrite = vi.fn();
    const bWrite = vi.fn();
    a.bind({ prop: aWrite });
    b.bind({ prop: bWrite });
    a.submit(propIntent('a'));
    b.submit(propIntent('b'));

    a.reset();
    expect(a.getSnapshot().claims).toHaveLength(0);
    a.submit(propIntent('a2'));
    expect(aWrite).toHaveBeenCalledTimes(2); // 默认保留绑定，兼容旧 facade

    b.reset();
    b.submit(propIntent('b2'));
    expect(bWrite).toHaveBeenCalledTimes(1); // reset 清栈，b2 无 writer
    expect(a.getSnapshot().claims).toHaveLength(1);
  });

  it('unbind 只移除当前 runtime 的对应 writer，不影响另一个 scope', () => {
    const a = createPerformanceSessionRuntime({ scope: 'a' });
    const b = createPerformanceSessionRuntime({ scope: 'b' });
    const aWrite = vi.fn();
    const bWrite = vi.fn();
    const unbindA = a.bind({ prop: aWrite });
    b.bind({ prop: bWrite });
    unbindA();
    unbindA();

    a.submit(propIntent('a'));
    b.submit(propIntent('b'));
    expect(aWrite).not.toHaveBeenCalled();
    expect(bWrite).toHaveBeenCalledTimes(1);
  });

  it('begin/reset/end 推进 generation，旧代际清理不能作用于新实例', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    const initial = runtime.generation;
    runtime.begin('old');
    const oldGeneration = runtime.generation;
    expect(oldGeneration).toBe(initial + 1);

    runtime.begin('new');
    expect(runtime.generation).toBeGreaterThan(oldGeneration);
    const current = runtime.generation;
    const cleanupIfCurrent = (generation: number) => {
      if (generation === runtime.generation) runtime.end('interrupt');
    };
    cleanupIfCurrent(oldGeneration);
    expect(runtime.getSnapshot().sceneId).toBe('new');
    cleanupIfCurrent(current);
    expect(runtime.getSnapshot().claims).toHaveLength(0);
  });

  it('旧异步请求晚到时，generation 守卫阻止它清理新 scene', async () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.begin('old');
    const oldGeneration = runtime.generation;
    let resolveOld!: () => void;
    const oldDone = new Promise<void>((resolve) => { resolveOld = resolve; });
    runtime.begin('new');

    const staleCleanup = (async () => {
      await oldDone;
      return runtime.endIfGeneration(oldGeneration, 'interrupt');
    })();
    resolveOld();
    await expect(staleCleanup).resolves.toBe(false);
    expect(runtime.getSnapshot().sceneId).toBe('new');
    expect(runtime.endIfGeneration(runtime.generation, 'replay')).toBe(true);
  });

  it('resetIfGeneration 拒绝旧代际，匹配时只重置自己的 state', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.begin('old');
    const old = runtime.generation;
    runtime.begin('new');
    expect(runtime.resetIfGeneration(old)).toBe(false);
    expect(runtime.getSnapshot().sceneId).toBe('new');
    expect(runtime.resetIfGeneration(runtime.generation)).toBe(true);
    expect(runtime.getSnapshot().sceneId).toBeNull();
  });

  it('旧 writer 函数与舞台 facade 共用默认 registry', () => {
    resetSessionWriters();
    performanceSession.reset();
    const write = vi.fn();
    const cleanup = vi.fn();
    const unbind = bindSessionWriters({ prop: write, cleanup });
    performanceSession.begin('legacy');
    performanceSession.submit(propIntent('legacy-prop'));
    expect(write).toHaveBeenCalledTimes(1);
    performanceSession.end('replay');
    expect(cleanup).toHaveBeenCalledWith('replay');
    unbind();
    resetSessionWriters();
  });

  it('cast writer 能收到已裁决的 cast intent', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'stage' });
    const cast = vi.fn();
    runtime.bind({ cast });
    runtime.submit({ id: 'cast-1', owner: 'script', channel: 'cast', at: 0 });
    expect(cast).toHaveBeenCalledTimes(1);
  });

  it('writer 同步异常返回 writerError，不打断提交方且 claim 保留', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'stage' });
    runtime.bind({
      prop: () => { throw new TypeError('secret stack / payload'); },
    });
    const decision = runtime.submit(propIntent('bad-writer'));
    expect(decision.accepted).toBe(true);
    expect(decision.writerError).toBe('TypeError');
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['prop:bad-writer']);
  });

  it('重复同因冲突/降级仍在本次 decision 带回 entry，供 cue 回执分类', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'stage' });
    const claim = (id: string, owner: string) => ({
      ...propIntent(id, owner), key: 'prop:shared',
    });
    runtime.submit(claim('owned', 'script'));
    const first = runtime.submit(claim('blocked-1', 'presence'));
    const second = runtime.submit(claim('blocked-2', 'presence'));
    expect(first.entry).toMatchObject({ kind: 'conflict', reason: 'resource-owned' });
    expect(second.accepted).toBe(false);
    expect(second.entry).toMatchObject({ kind: 'conflict', reason: 'resource-owned' });

    const degraded = (id: string) => ({
      id, owner: 'script', channel: 'prop' as const, at: 0,
      degraded: { reason: 'prop:missing' },
    });
    expect(runtime.submit(degraded('d1')).entry).toMatchObject({
      kind: 'degraded', reason: 'prop:missing',
    });
    expect(runtime.submit(degraded('d2')).entry).toMatchObject({
      kind: 'degraded', reason: 'prop:missing',
    });
  });

  it('重复冲突按本次资源的当前占用者回溯，不串到同 channel 的其他 key', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'stage' });
    const claim = (id: string, owner: string, key: string) => ({
      ...propIntent(id, owner), key,
    });
    runtime.submit(claim('a-owned', 'script', 'prop:a'));
    runtime.submit(claim('b-owned', 'director', 'prop:b'));
    expect(runtime.submit(claim('a-block-1', 'presence', 'prop:a')).entry).toMatchObject({
      other: 'script',
    });
    expect(runtime.submit(claim('b-block', 'presence', 'prop:b')).entry).toMatchObject({
      other: 'director',
    });
    expect(runtime.submit(claim('a-block-2', 'presence', 'prop:a')).entry).toMatchObject({
      kind: 'conflict', other: 'script', reason: 'resource-owned',
    });
  });

  it('runWriter=false 只占 claim 不分发；releaseIntent 不删同 owner 的新意图', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    const writer = vi.fn();
    runtime.bind({ prop: writer });
    const old = { ...propIntent('old'), key: 'prop:shared' };
    const current = { ...propIntent('new'), key: 'prop:shared' };
    runtime.submit(old, { runWriter: false });
    expect(writer).not.toHaveBeenCalled();
    runtime.submit(current);
    expect(writer).toHaveBeenCalledTimes(1);
    expect(runtime.releaseIntent('old')).toBe(false);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    expect(runtime.releaseIntent('new')).toBe(true);
    expect(runtime.getSnapshot().claims).toHaveLength(0);
  });

  it('两个 scope 同 key 并发提交与 end 只影响自身 claims/entries', () => {
    const a = createPerformanceSessionRuntime({ scope: 'a' });
    const b = createPerformanceSessionRuntime({ scope: 'b' });
    const claim = (id: string) => ({ ...propIntent(id), key: 'prop:shared' });
    expect(a.submit(claim('a1')).accepted).toBe(true);
    expect(b.submit(claim('b1')).accepted).toBe(true);
    expect(a.getSnapshot().claims.map((c) => c.owner)).toEqual(['script']);
    expect(b.getSnapshot().claims.map((c) => c.owner)).toEqual(['script']);
    a.end('interrupt');
    expect(a.getSnapshot().claims).toHaveLength(0);
    expect(b.getSnapshot().claims).toHaveLength(1);
  });

  it('end/begin 后旧代际 cleanup 晚到不能清理新 claims', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.begin('old');
    const old = runtime.generation;
    runtime.end('exit');
    runtime.begin('new');
    runtime.submit(propIntent('new-prop'));
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    expect(runtime.endIfGeneration(old, 'exit')).toBe(false);
    expect(runtime.resetIfGeneration(old)).toBe(false);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
  });

  it('重复 missing-key/missing-regions 系统降级也回传稳定原因', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'stage' });
    for (const id of ['scene-1', 'scene-2']) {
      expect(runtime.submit({
        id, owner: 'script', channel: 'scene', at: 0,
      }).entry).toMatchObject({ kind: 'degraded', reason: 'missing-key' });
    }
    for (const id of ['body-1', 'body-2']) {
      expect(runtime.submit({
        id, owner: 'script', channel: 'body', regions: [], at: 0,
      }).entry).toMatchObject({ kind: 'degraded', reason: 'missing-regions' });
    }
  });
});
