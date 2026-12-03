import { describe, expect, it } from 'vitest';
import type { StagePropPlacement } from '../prop-asset';
import { StageSceneSlots } from './stage-scenes';

/** v6.9.1：场景组分槽——presence / 剧本各自占用，一方收起不拖累另一方 */
describe('场景组按占用者分槽', () => {
  it('合并各占用者；同 id 先登记者优先；收起只清自己的槽', () => {
    const calls: Array<readonly StagePropPlacement[]> = [];
    const slots = new StageSceneSlots((placements) => calls.push(placements));

    slots.set('presence', [{ id: 'desk', x: 0, y: 0, z: 0.3, rotationY: 0, scale: 1 }]);
    slots.set('script', [
      { id: 'desk', x: 0, y: 0, z: 0.4, rotationY: 0, scale: 1 },
      { id: 'laptop', x: 0, y: 0.955, z: 0.34, rotationY: 0, scale: 0.72 },
    ]);
    const merged = calls.at(-1) ?? [];
    expect(merged.map((item) => item.id)).toEqual(['desk', 'laptop']);
    expect(merged.find((item) => item.id === 'desk')?.z).toBeCloseTo(0.3);

    slots.set('script', null);
    expect(calls.at(-1)?.map((item) => item.id)).toEqual(['desk']);

    slots.set('presence', []);
    expect(calls.at(-1)).toEqual([]);
  });
});
