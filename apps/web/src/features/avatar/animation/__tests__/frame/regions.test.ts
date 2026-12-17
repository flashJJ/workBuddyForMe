import { describe, expect, it } from 'vitest';
import type { BoneMask } from '../../contracts';
import { excludeHeldArms, heldArmMask } from '../../frame/regions';

describe('持物手 BoneMask', () => {
  it('heldArmMask 按手侧给出独占手臂区域', () => {
    expect(heldArmMask('left').include).toEqual(['leftArm']);
    expect(heldArmMask('right').include).toEqual(['rightArm']);
    expect(heldArmMask('both').include).toEqual(['leftArm', 'rightArm']);
  });

  it('excludeHeldArms 从全身 mask 剔除持物臂且不修改原对象', () => {
    const all: BoneMask = {
      include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'],
    };
    expect(excludeHeldArms(all, 'right').include).toEqual([
      'spine', 'head', 'leftArm', 'leftLeg', 'rightLeg',
    ]);
    expect(excludeHeldArms(all, 'both').include).toEqual(['spine', 'head', 'leftLeg', 'rightLeg']);
    expect(excludeHeldArms(all, null)).toBe(all);
    expect(all.include).toHaveLength(6);
  });
});
