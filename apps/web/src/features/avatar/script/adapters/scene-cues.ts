import { scenePlacements, type SceneSetPreset } from '../../vrm/props/scene/scene-sets';
import type { StagePropPlacement } from '../../vrm/props/prop-asset';
import type { VrmCueTarget } from './contracts';

/**
 * v6.9：剧本场景组 cue 执行器。
 *
 * 一个剧本场景可以 show/hide 多个场景组；不同场景共用同一组时按剧本场景引用计数，
 * 结束时不抢卸别的场景仍在用的组。
 *
 * v6.9.2：行为必需的场景组不再由这里猜——`VrmSession` 的行为绑定每帧确认
 * 「当前行为是否还需要道具」；这里只处理剧本显式写的 scene cue。
 */

export interface SceneCueHost {
  controller: VrmCueTarget;
  preset?: SceneSetPreset;
  warn: (message: string, ...args: unknown[]) => void;
}

export class SceneCueDriver {
  /** 显式 scene cue：剧本场景 id → 正在显示的 scene set id 集合 */
  private readonly explicitScenes = new Map<string, Set<string>>();

  constructor(private readonly host: SceneCueHost) {}

  apply(scene: string, action: 'show' | 'hide', scriptSceneId: string): void {
    const placements = scenePlacements(scene, this.host.preset ?? 'pet');
    if (!placements) {
      this.host.warn('[VrmCueAdapter] 未登记场景组，跳过:', scene);
      return;
    }
    const sets = this.explicitScenes.get(scriptSceneId) ?? new Set<string>();
    if (action === 'show') sets.add(scene);
    else sets.delete(scene);
    if (sets.size > 0) this.explicitScenes.set(scriptSceneId, sets);
    else this.explicitScenes.delete(scriptSceneId);
    this.sync();
  }

  /** 剧本场景结束：移除本场景的显式组，其它场景仍在用的组保留 */
  end(scriptSceneId: string): void {
    if (this.explicitScenes.delete(scriptSceneId)) this.sync();
  }

  /** 合并显式场景组，按占用者槽位一次写入（同 id 去重） */
  private sync(): void {
    const merged = new Map<string, StagePropPlacement>();
    for (const sets of this.explicitScenes.values()) {
      for (const scene of sets) {
        for (const item of scenePlacements(scene, this.host.preset ?? 'pet') ?? []) {
          if (!merged.has(item.id)) merged.set(item.id, item);
        }
      }
    }
    const placements = [...merged.values()];
    // v6.9.1：优先走分槽接口，剧本收起时不会误删行为绑定/舞台指令的场景组
    if (this.host.controller.syncStageScene) {
      this.host.controller.syncStageScene('script', placements.length > 0 ? placements : null);
      return;
    }
    this.host.controller.syncStageProps?.(placements);
  }
}
