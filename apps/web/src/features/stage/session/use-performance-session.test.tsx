// @vitest-environment jsdom
import * as React from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { usePerformanceSession } from './use-performance-session';
import { performanceSession } from './performance-session';
import { resetSessionWriters } from './session-writers';

afterEach(() => {
  performanceSession.reset();
  resetSessionWriters();
});

describe('usePerformanceSession generation lifecycle', () => {
  it('旧 scene effect cleanup 不重置新 scene，暴露的 generation 随 begin 变化', () => {
    const { result, rerender } = renderHook(({ sceneId }) => usePerformanceSession(sceneId), {
      initialProps: { sceneId: 'old' },
    });
    const oldGeneration = result.current.currentGeneration();
    expect(performanceSession.getSnapshot().sceneId).toBe('old');

    rerender({ sceneId: 'new' });
    expect(result.current.currentGeneration()).toBeGreaterThan(oldGeneration);
    expect(performanceSession.getSnapshot().sceneId).toBe('new');
    expect(result.current.resetIfGeneration(oldGeneration)).toBe(false);
    expect(performanceSession.getSnapshot().sceneId).toBe('new');

    act(() => { result.current.restart(); });
    expect(performanceSession.getSnapshot().sceneId).toBe('new');
  });

  it('end/restart 保持 session 对象身份，不触发依赖整个 session 的舞台 effect 重跑', () => {
    let effectRuns = 0;
    const { result } = renderHook(() => {
      const session = usePerformanceSession('stable');
      const sessionRef = React.useRef(session);
      React.useEffect(() => {
        effectRuns += 1;
        sessionRef.current = session;
      }, [session]);
      return session;
    });
    expect(effectRuns).toBe(1);
    const first = result.current;
    act(() => { result.current.restart(); });
    expect(result.current).toBe(first);
    expect(effectRuns).toBe(1);
  });
});
