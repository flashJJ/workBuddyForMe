import type { StagePropPlacement } from '../prop-asset';
import { scenePlacements, sceneSetIdForBehavior } from './scene-sets';

export type BehaviorScenePreset = 'pet' | 'stage' | 'none';

/**
 * v6.9.2：行为 → 场景组绑定。
 *
 * 有些行为天然需要道具（伏案要桌子、写字要纸）。绑定不靠调用方记得挂/收，
 * 而是每帧由道具层反向确认「当前行为是否还需要我」：
 * - 行为没变且预设没变 → 不重复写入；
 * - 行为切走 / 无映射 / 道具开关关闭 → 收起自己那一槽；
 * - 换模型后新控制器第一帧自动补挂，不依赖 presence 的记忆。
 */
export class BehaviorSceneBinding {
  private lastBehavior: string | null | undefined;
  private lastPreset: BehaviorScenePreset | undefined;

  constructor(
    private readonly options: {
      preset: () => BehaviorScenePreset;
      behavior: () => string | null;
      apply: (placements: readonly StagePropPlacement[] | null) => void;
    },
  ) {}

  sync(): void {
    const preset = this.options.preset();
    const behavior = preset === 'none' ? null : this.options.behavior();
    if (preset === this.lastPreset && behavior === this.lastBehavior) return;
    this.lastPreset = preset;
    this.lastBehavior = behavior;
    const scene = behavior ? sceneSetIdForBehavior(behavior) : null;
    const placements =
      scene && preset !== 'none' ? scenePlacements(scene, preset) : null;
    this.options.apply(placements);
  }
}
