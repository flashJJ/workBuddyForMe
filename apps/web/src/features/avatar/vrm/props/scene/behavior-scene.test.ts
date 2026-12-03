import { describe, expect, it } from 'vitest';
import type { StagePropPlacement } from '../prop-asset';
import { BehaviorSceneBinding, type BehaviorScenePreset } from './behavior-scene';

/** v6.9.2：道具反向确认行为是否还需要它 */
function setup() {
  const calls: Array<readonly StagePropPlacement[] | null> = [];
  let behavior: string | null = null;
  let preset: BehaviorScenePreset = 'pet';
  const binding = new BehaviorSceneBinding({
    preset: () => preset,
    behavior: () => behavior,
    apply: (placements) => calls.push(placements),
  });
  return {
    binding,
    calls,
    setBehavior: (id: string | null) => {
      behavior = id;
    },
    setPreset: (next: BehaviorScenePreset) => {
      preset = next;
    },
  };
}

describe('行为→场景组绑定', () => {
  it('伏案行为自动带桌，行为切走收起', () => {
    const { binding, calls, setBehavior } = setup();
    setBehavior('behavior.work-focus');
    binding.sync();
    expect(calls.at(-1)?.map((item) => item.id)).toEqual(['desk', 'laptop', 'papers']);
    setBehavior('behavior.idle');
    binding.sync();
    expect(calls.at(-1)).toBeNull();
  });

  it('行为没变不重复写入', () => {
    const { binding, calls, setBehavior } = setup();
    setBehavior('behavior.work-focus');
    binding.sync();
    binding.sync();
    binding.sync();
    expect(calls).toHaveLength(1);
  });

  it('无映射行为只清空自己那一槽', () => {
    const { binding, calls, setBehavior } = setup();
    setBehavior('behavior.bow');
    binding.sync();
    expect(calls).toEqual([null]);
  });

  it('道具开关关闭时收起，重新打开后按当前行为补挂', () => {
    const { binding, calls, setBehavior, setPreset } = setup();
    setBehavior('behavior.work-focus');
    binding.sync();
    expect(calls).toHaveLength(1);
    setPreset('none');
    binding.sync();
    expect(calls.at(-1)).toBeNull();
    setPreset('pet');
    binding.sync();
    expect(calls.at(-1)?.map((item) => item.id)).toEqual(['desk', 'laptop', 'papers']);
  });
});
