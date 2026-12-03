import { afterEach, describe, expect, it } from 'vitest';
import { guestCard, registerGuestCards, resetGuestCards, resolveSceneGuests } from './guest-cards';

afterEach(() => resetGuestCards());

describe('v6.13 M1：客串角色卡', () => {
  it('注册后可按 id 取卡，剧本缺省字段由卡片补全', () => {
    registerGuestCards([
      {
        id: 'neighbor',
        model: 'vrm:builtin:feibi',
        name: '邻居',
        scale: { from: 0.82, to: 1, durationMs: 600 },
      },
    ]);
    expect(guestCard('neighbor')?.model).toBe('vrm:builtin:feibi');

    const { guests, problems } = resolveSceneGuests([{ id: 'neighbor' }]);
    expect(problems).toEqual([]);
    expect(guests[0]).toMatchObject({
      id: 'neighbor',
      model: 'vrm:builtin:feibi',
      name: '邻居',
      scale: { from: 0.82, to: 1 },
    });
  });

  it('剧本内联字段覆盖卡片；两处都没有模型时丢弃并记问题', () => {
    registerGuestCards([{ id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居' }]);
    const { guests } = resolveSceneGuests([
      { id: 'neighbor', model: 'vrm:builtin:rankaluli', name: '快递员' },
    ]);
    expect(guests[0]).toMatchObject({ model: 'vrm:builtin:rankaluli', name: '快递员' });

    const missing = resolveSceneGuests([{ id: 'courier' }]);
    expect(missing.guests).toEqual([]);
    expect(missing.problems).toEqual(['guest:card:missing:courier']);
  });
});
