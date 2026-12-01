// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { buildScriptCast } from '../../script/script-cast';
import { useScriptProps } from '../use-script-props';

const cast = buildScriptCast(['actor:xuetuan']);

describe('useScriptProps（v6.3 收场清理）', () => {
  it('clear 把手持件切成 detach，并清空舞台共享计划', () => {
    const { result } = renderHook(() => useScriptProps());
    act(() => {
      result.current.apply({ kind: 'prop', prop: 'teacup', action: 'attach' }, cast);
      result.current.apply({ kind: 'prop', prop: 'table', action: 'show' }, cast);
    });
    const slot = cast.defaultSlot;
    expect(result.current.cues[slot]?.action).toBe('attach');
    expect(result.current.stage.map((item) => item.id)).toContain('table');
    const before = result.current.keys[slot] ?? 0;

    act(() => {
      result.current.clear();
    });
    expect(result.current.cues[slot]).toMatchObject({ action: 'detach', prop: 'teacup' });
    expect(result.current.keys[slot]).toBe(before + 1);
    expect(result.current.stage).toEqual([]);
  });

  it('重复 clear 不再触发新 cue', () => {
    const { result } = renderHook(() => useScriptProps());
    act(() => {
      result.current.apply({ kind: 'prop', prop: 'book', action: 'attach' }, cast);
    });
    act(() => {
      result.current.clear();
    });
    const keys = result.current.keys;
    act(() => {
      result.current.clear();
    });
    expect(result.current.keys).toBe(keys);
  });
});
