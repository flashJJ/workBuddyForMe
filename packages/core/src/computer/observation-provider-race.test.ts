import { describe, expect, it } from 'vitest';
import type { WindowInfo } from '@wbfm/shared/schemas';
import {
  WindowUiaObservationProvider,
  type DesktopObservationResult,
  type ObservationChannel,
} from './observation-provider';

const spatialRect = {
  space: 'dipGlobal' as const, x: -400, y: 20, width: 800, height: 600,
  displayId: 'left', scaleFactor: 1.5, geometryVersion: 3, observedAt: 1000,
};

function win(overrides: Partial<WindowInfo> = {}): WindowInfo {
  return {
    handle: '1234', title: '无标题 - 记事本', processName: 'notepad', processId: 42,
    rect: { x: 0, y: 0, width: 800, height: 600 }, spatialRect, isForeground: true, ...overrides,
  };
}

function makeProvider(channel: ObservationChannel) {
  return new WindowUiaObservationProvider({ channel, now: () => 1000, ttlMs: 5000 });
}

function unique(result: DesktopObservationResult) {
  if (result.status !== 'unique') throw new Error(`expected unique, got ${result.status}:${result.reason}`);
  return result;
}

const unusedUia: ObservationChannel['uiaList'] = async () => { throw new Error('unused'); };

describe('WindowUiaObservationProvider in-flight ordering', () => {
  it('较慢的旧观察晚到不得覆盖新观察，也不得用旧矩形抬高新代际', async () => {
    let releaseSlow!: (value: { windows: WindowInfo[] }) => void;
    let calls = 0;
    const channel: ObservationChannel = {
      windowList: async () => {
        calls += 1;
        if (calls === 1) {
          return await new Promise<{ windows: WindowInfo[] }>((resolve) => { releaseSlow = resolve; });
        }
        return { windows: [win({ spatialRect: { ...spatialRect, x: 120 } })] };
      },
      uiaList: unusedUia,
    };
    const provider = makeProvider(channel);
    const slow = provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' });
    const fresh = unique(await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' }));
    expect(fresh.target.observationGeneration).toBe(1);
    releaseSlow({ windows: [win()] });
    expect(await slow).toMatchObject({ status: 'unavailable', reason: 'stale-observation' });
    expect(provider.registry.size).toBe(1);
    expect(provider.registry.get('w1', 1, 1000)?.targetRect?.x).toBe(120);
    expect(provider.registry.get('w1', 2, 1000)).toBeNull();
  });

  it('旧观察失败晚到不得删除新请求已提交的目标', async () => {
    let releaseSlow!: (value: { windows: WindowInfo[] }) => void;
    let calls = 0;
    const channel: ObservationChannel = {
      windowList: async () => {
        calls += 1;
        if (calls === 1) return { windows: [win()] };
        if (calls === 2) {
          return await new Promise<{ windows: WindowInfo[] }>((resolve) => { releaseSlow = resolve; });
        }
        return { windows: [win({ spatialRect: { ...spatialRect, x: 120 } })] };
      },
      uiaList: unusedUia,
    };
    const provider = makeProvider(channel);
    unique(await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' }));
    const slowFail = provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' });
    const fresh = unique(await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' }));
    expect(fresh.target.observationGeneration).toBe(2);
    releaseSlow({ windows: [] });
    expect(await slowFail).toMatchObject({ status: 'unavailable', reason: 'empty' });
    expect(provider.registry.get('w1', 2, 1000)?.targetRect?.x).toBe(120);
    expect(provider.registry.size).toBe(1);
  });

  it('暂停清除后，暂停前已发出的在途观察不能重新提交目标', async () => {
    let release!: (value: { windows: WindowInfo[] }) => void;
    const channel: ObservationChannel = {
      windowList: async () => await new Promise<{ windows: WindowInfo[] }>((resolve) => { release = resolve; }),
      uiaList: unusedUia,
    };
    const provider = makeProvider(channel);
    const inflight = provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' });
    const paused = await provider.observe(
      { kind: 'window', titleQuery: '记事' }, { context: { meeting: true } },
    );
    expect(paused).toMatchObject({ status: 'unavailable', reason: 'meeting' });
    release({ windows: [win()] });
    expect(await inflight).toMatchObject({ status: 'unavailable', reason: 'observation-cleared' });
    expect(provider.registry.size).toBe(0);
  });

  it('clearTargets 后旧请求失效，新请求从新代际重新开始', async () => {
    let releaseSlow!: (value: { windows: WindowInfo[] }) => void;
    let calls = 0;
    const channel: ObservationChannel = {
      windowList: async () => {
        calls += 1;
        if (calls === 1) {
          return await new Promise<{ windows: WindowInfo[] }>((resolve) => { releaseSlow = resolve; });
        }
        return { windows: [win({ spatialRect: { ...spatialRect, x: 120 } })] };
      },
      uiaList: unusedUia,
    };
    const provider = makeProvider(channel);
    const slow = provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' });
    provider.clearTargets();
    const fresh = unique(await provider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' }));
    expect(fresh.target.observationGeneration).toBe(1);
    releaseSlow({ windows: [win()] });
    expect(await slow).toMatchObject({ status: 'unavailable', reason: 'observation-cleared' });
    expect(provider.registry.get('w1', 1, 1000)?.targetRect?.x).toBe(120);
  });
});
