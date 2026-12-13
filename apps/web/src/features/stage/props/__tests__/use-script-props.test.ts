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

  it('v6.17 resolveSlot：手持按席位、舞台共享按渲染席位、收走后为 null', () => {
    const trio = buildScriptCast(['actor:xuetuan', 'actor:rankaluli', 'actor:feibi']);
    const { result } = renderHook(() => useScriptProps(trio.members));
    expect(result.current.resolveSlot('teacup')).toBeNull();

    act(() => {
      result.current.apply({ kind: 'prop', prop: 'teacup', action: 'hold', actor: 'actor:feibi' }, trio);
    });
    expect(result.current.resolveSlot('teacup')).toBe('right');

    act(() => {
      result.current.apply({ kind: 'prop', prop: 'table', action: 'show' }, trio);
    });
    expect(result.current.resolveSlot('table')).toBe('center');

    act(() => {
      result.current.apply({ kind: 'prop', prop: 'teacup', action: 'place', slot: 'left' }, trio);
    });
    // place 后转入舞台共享计划，按渲染席位解析
    expect(result.current.resolveSlot('teacup')).toBe('center');

    act(() => {
      result.current.clear();
    });
    expect(result.current.resolveSlot('teacup')).toBeNull();
    expect(result.current.resolveSlot('table')).toBeNull();
  });

  it('sit 后接手持道具不覆盖座椅通道；clear 分别收手并隐藏座椅', () => {
    const { result } = renderHook(() => useScriptProps());
    act(() => {
      result.current.apply({ kind: 'prop', prop: 'chair', action: 'sit' }, cast);
    });
    const seatKey = result.current.seatKeys[cast.defaultSlot] ?? 0;
    act(() => {
      result.current.apply({ kind: 'prop', prop: 'teacup', action: 'attach' }, cast);
    });
    expect(result.current.cues[cast.defaultSlot]).toMatchObject({ action: 'attach', prop: 'teacup' });
    expect(result.current.seatCues[cast.defaultSlot]).toMatchObject({ action: 'sit', prop: 'chair' });

    act(() => {
      result.current.clear();
    });
    expect(result.current.cues[cast.defaultSlot]).toMatchObject({ action: 'detach', prop: 'teacup' });
    expect(result.current.seatCues[cast.defaultSlot]).toMatchObject({ action: 'hide', prop: 'chair', seat: true });
    expect(result.current.seatKeys[cast.defaultSlot]).toBe(seatKey + 1);
    const keys = result.current.seatKeys;
    act(() => {
      result.current.clear();
    });
    expect(result.current.seatKeys).toBe(keys);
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
