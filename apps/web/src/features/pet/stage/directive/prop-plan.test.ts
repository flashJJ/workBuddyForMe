import { describe, expect, it } from 'vitest';
import { planPetPropAction, type PetPropAction } from './prop-plan';

function propAction(input: Omit<PetPropAction, 'kind'>): PetPropAction {
  return { kind: 'prop', ...input } as PetPropAction;
}

function planOf(outcome: ReturnType<typeof planPetPropAction>) {
  expect(outcome.ok).toBe(true);
  return outcome.ok ? outcome.plan : [];
}

describe('v6.3 M2：prop 落点计划', () => {
  it('attach：挂手同时从落点计划移除同 id', () => {
    const previous = [{ id: 'teacup', x: 0, y: 0, z: 0, rotationY: 0, scale: 1 }];
    const outcome = planPetPropAction(propAction({ prop: 'teacup', action: 'attach' }), previous);
    expect(outcome).toMatchObject({ ok: true, hand: 'attach' });
    expect(planOf(outcome)).toEqual([]);
  });

  it('place：默认落到承托件台面（table.topY + placeOffset）', () => {
    const outcome = planPetPropAction(
      propAction({ prop: 'teacup', action: 'place' }),
      [],
      { current: { x: 0, z: 0 } },
    );
    expect(outcome).toMatchObject({ ok: true, hand: 'detach' });
    const plan = planOf(outcome);
    expect(plan.find((item) => item.id === 'table')).toMatchObject({
      x: 0.34,
      y: 0,
      z: 0.18,
    });
    const cup = plan.find((item) => item.id === 'teacup');
    expect(cup).toMatchObject({ base: 'table', z: 0.21 });
    expect(cup?.x).toBeCloseTo(0.41);
    expect(cup?.y).toBeCloseTo(0.26);
  });

  it('place：显式坐标 / 槽位优先于承托件', () => {
    const explicit = planOf(
      planPetPropAction(
        propAction({ prop: 'teacup', action: 'place', position: { x: 0.2, z: -0.3 } }),
        [],
      ),
    );
    expect(explicit.find((item) => item.id === 'teacup')).toMatchObject({
      x: 0.2,
      z: -0.3,
      y: 0,
      base: 'table',
    });

    const slotted = planOf(
      planPetPropAction(propAction({ prop: 'teacup', action: 'place', slot: 'left' }), []),
    );
    const cup = slotted.find((item) => item.id === 'teacup');
    expect(cup?.z).toBe(0);
    expect(cup?.x).toBeCloseTo(-0.32);
  });

  it('place：无承托件时落在角色当前站位', () => {
    const plan = planOf(
      planPetPropAction(propAction({ prop: 'pen', action: 'place' }), [], {
        current: { x: 0.5, z: -0.2 },
      }),
    );
    expect(plan.find((item) => item.id === 'pen')).toMatchObject({ x: 0.5, z: -0.2, y: 0 });
  });

  it('show 场景件 / hide 连带承托件', () => {
    const shown = planOf(planPetPropAction(propAction({ prop: 'table', action: 'show' }), []));
    expect(shown).toHaveLength(1);
    const withCup = planOf(
      planPetPropAction(propAction({ prop: 'teacup', action: 'place' }), shown),
    );
    expect(withCup).toHaveLength(2);

    const hidden = planOf(planPetPropAction(propAction({ prop: 'table', action: 'hide' }), withCup));
    expect(hidden).toEqual([]);
  });

  it('show 手持件按挂手处理', () => {
    const outcome = planPetPropAction(propAction({ prop: 'teacup', action: 'show' }), []);
    expect(outcome).toMatchObject({ ok: true, hand: 'attach' });
  });

  it('未知道具 / 未知槽位回 unknown_capability', () => {
    expect(
      planPetPropAction(propAction({ prop: 'nope', action: 'show' }), []),
    ).toMatchObject({ ok: false, reason: 'unknown_capability' });
    expect(
      planPetPropAction(propAction({ prop: 'teacup', action: 'place', slot: 'nowhere' }), []),
    ).toMatchObject({ ok: false, reason: 'unknown_capability' });
  });
});
