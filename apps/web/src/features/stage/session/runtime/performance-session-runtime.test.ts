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
});
