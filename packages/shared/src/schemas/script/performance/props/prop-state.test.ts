import { describe, expect, it } from 'vitest';
import { MAX_PROPS_PER_SCENE, PropInteraction } from './prop-state';

describe('道具交互状态机（M3 T3.1）', () => {
  it('未持有 → 持有 → 使用 → 放置', () => {
    const prop = new PropInteraction();
    expect(prop.apply('use')).toMatchObject({ ok: false });
    expect(prop.current).toBe('absent');

    expect(prop.apply('hold')).toEqual({ ok: true, status: 'held' });
    expect(prop.apply('use')).toEqual({ ok: true, status: 'held' });
    expect(prop.apply('place')).toEqual({ ok: true, status: 'placed' });
    expect(prop.apply('put-away')).toEqual({ ok: true, status: 'absent' });
  });

  it('give 交出后不能再 use；detach/hide 回到未持有', () => {
    const prop = new PropInteraction();
    prop.apply('hold');
    expect(prop.apply('give')).toEqual({ ok: true, status: 'given' });
    expect(prop.apply('use').ok).toBe(false);
    expect(prop.apply('hide')).toEqual({ ok: true, status: 'absent' });
  });

  it('场景道具 show 视为已放置；reset 可回到初始', () => {
    const prop = new PropInteraction();
    expect(prop.apply('show')).toEqual({ ok: true, status: 'placed' });
    prop.reset();
    expect(prop.current).toBe('absent');
  });

  it('单场道具预算为 4', () => {
    expect(MAX_PROPS_PER_SCENE).toBe(4);
  });
});
