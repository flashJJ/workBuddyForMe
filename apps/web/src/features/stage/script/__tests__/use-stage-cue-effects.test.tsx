// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StageSlotPlacement } from '@wbfm/shared/schemas';
import { buildScriptCast } from '../script-cast';
import { useStageCueEffects } from '../cues/use-stage-cue-effects';

const cast = buildScriptCast(['actor:xuetuan', 'actor:rankaluli']);

function setup() {
  const applyDirection = vi.fn();
  const controllerRef = { current: { applyDirection } };
  const lineSeqRef = { current: 0 };
  const setIndex = vi.fn();
  const setCurrent = vi.fn();
  const setPositions = vi.fn();
  const hook = renderHook(() => useStageCueEffects({
    controllerRef: controllerRef as never,
    lineSeqRef,
    setIndex,
    setCurrent,
    setPositions,
  }));
  return { ...hook, applyDirection, lineSeqRef, setIndex, setCurrent, setPositions };
}

describe('useStageCueEffects', () => {
  it('表情只走 expression；字幕先 focus 再 speech，并更新旧序号/当前台词', () => {
    const { result, applyDirection, lineSeqRef, setIndex, setCurrent } = setup();
    act(() => {
      result.current.applyExpression({ slot: 'center', tag: 'joy', intensity: 2 });
      result.current.applySubtitle({
        slot: 'center', text: '你好', seq: 4, ttlMs: 5000, focus: true,
      });
    });
    expect(applyDirection.mock.calls.map(([direction]) => direction)).toEqual([
      { t: 'expression', slot: 'center', tag: 'joy', intensity: 2 },
      { t: 'focus', slot: 'center' },
      { t: 'speech', slot: 'center', text: '你好', seq: 4, ttlMs: 5000 },
    ]);
    expect(lineSeqRef.current).toBe(5);
    expect(setIndex).toHaveBeenCalledWith(5);
    expect(setCurrent).toHaveBeenCalledWith({ slot: 'center', text: '你好' });
  });

  it('focus=false 只写 speech；move 使用函数式位置更新，保留前序站位', () => {
    const { result, applyDirection, setPositions } = setup();
    act(() => {
      result.current.applySubtitle({
        slot: 'left', text: '画外音', seq: 0, ttlMs: 1000, focus: false,
      });
    });
    expect(applyDirection).toHaveBeenCalledTimes(1);
    expect(applyDirection).toHaveBeenCalledWith(expect.objectContaining({ t: 'speech' }));

    act(() => {
      result.current.applyRootMove({
        slot: 'center', cast, cue: { kind: 'move', to: { slot: 'left' } },
      });
    });
    expect(setPositions).toHaveBeenCalledTimes(1);
    const updater = setPositions.mock.calls[0]![0] as (
      prev: Partial<Record<'center' | 'left' | 'right', StageSlotPlacement>>
    ) => Partial<Record<'center' | 'left' | 'right', StageSlotPlacement>>;
    const previous = { right: { x: 0.8, y: 0.7, scale: 1 } };
    const next = updater(previous);
    expect(next.right).toEqual(previous.right);
    expect(next.center).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
  });
});
