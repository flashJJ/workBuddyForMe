import { scenePlacements, type SceneSetPreset } from '../../vrm/props/scene-sets';
import type { StagePropPlacement } from '../../vrm/props/prop-asset';
import type { VrmCueTarget } from './contracts';

/**
 * v6.9：剧本场景组 cue 执行器。
 *
 * 一个剧本场景可以 show/hide 多个场景组；不同场景共用同一组时按剧本场景引用计数，
 * 结束时不抢卸别的场景仍在用的组。
 */

export interface SceneCueHost {
  controller: VrmCueTarget;
  preset?: SceneSetPreset;
  warn: (message: string, ...args: unknown[]) => void;
}

export class SceneCueDriver {
  /** 剧本场景 id → 正在显示的 scene set id 集合 */
  private readonly sceneSets = new Map<string, Set<string>>();

  constructor(private readonly host: SceneCueHost) {}

  apply(scene: string, action: 'show' | 'hide', scriptSceneId: string): void {
    const placements = scenePlacements(scene, this.host.preset ?? 'pet');
    if (!placements) {
      this.host.warn('[VrmCueAdapter] 未登记场景组，跳过:', scene);
      return;
    }
    const sets = this.sceneSets.get(scriptSceneId) ?? new Set<string>();
    if (action === 'show') sets.add(scene);
    else sets.delete(scene);
    if (sets.size > 0) this.sceneSets.set(scriptSceneId, sets);
    else this.sceneSets.delete(scriptSceneId);
    this.sync();
  }

  /** 剧本场景结束：移除本场景的组，其它场景仍在用的组保留 */
  end(scriptSceneId: string): void {
    if (!this.sceneSets.delete(scriptSceneId)) return;
    this.sync();
  }

  /** 合并所有场景的摆放并通过 syncStage 一次写入（同 id 去重） */
  private sync(): void {
    const merged = new Map<string, StagePropPlacement>();
    for (const sets of this.sceneSets.values()) {
      for (const scene of sets) {
        for (const item of scenePlacements(scene, this.host.preset ?? 'pet') ?? []) {
          merged.set(item.id, item);
        }
      }
    }
    this.host.controller.syncStageProps?.([...merged.values()]);
  }
}
