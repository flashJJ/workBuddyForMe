import {
  scenePlacements,
  sceneSetIdForBehavior,
  type SceneSetPreset,
} from '../../vrm/props/scene/scene-sets';
import type { StagePropPlacement } from '../../vrm/props/prop-asset';
import type { VrmCueTarget } from './contracts';

/**
 * v6.9：剧本场景组 cue 执行器。
 *
 * 一个剧本场景可以 show/hide 多个场景组；不同场景共用同一组时按剧本场景引用计数，
 * 结束时不抢卸别的场景仍在用的组。
 *
 * v6.9.1：行为自带场景组时（`BEHAVIOR_SCENES`）自动带上，与显式 scene cue 分开记账——
 * 剧本写了 `hide` 但行为仍是伏案时，桌子保留；行为切走时自动收起。
 */

export interface SceneCueHost {
  controller: VrmCueTarget;
  preset?: SceneSetPreset;
  warn: (message: string, ...args: unknown[]) => void;
}

export class SceneCueDriver {
  /** 显式 scene cue：剧本场景 id → 正在显示的 scene set id 集合 */
  private readonly explicitScenes = new Map<string, Set<string>>();
  /** 行为自动带出的场景组：剧本场景 id → 当前行为对应的 scene set（最多一个） */
  private readonly autoScenes = new Map<string, Set<string>>();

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

  /** v6.9.1：行为 cue 自动带出场景组；同一剧本场景切换行为时换组，无映射则收起 */
  applyBehavior(behavior: string, scriptSceneId: string): void {
    const scene = sceneSetIdForBehavior(behavior);
    const current = this.autoScenes.get(scriptSceneId)?.values().next().value ?? null;
    if (current === scene) return;
    if (scene) this.autoScenes.set(scriptSceneId, new Set([scene]));
    else this.autoScenes.delete(scriptSceneId);
    this.sync();
  }

  /** 剧本场景结束：移除本场景的显式与自动组，其它场景仍在用的组保留 */
  end(scriptSceneId: string): void {
    const removedExplicit = this.explicitScenes.delete(scriptSceneId);
    const removedAuto = this.autoScenes.delete(scriptSceneId);
    if (removedExplicit || removedAuto) this.sync();
  }

  /** 合并显式与自动场景组，按占用者槽位一次写入（同 id 去重） */
  private sync(): void {
    const merged = new Map<string, StagePropPlacement>();
    for (const map of [this.explicitScenes, this.autoScenes]) {
      for (const sets of map.values()) {
        for (const scene of sets) {
          for (const item of scenePlacements(scene, this.host.preset ?? 'pet') ?? []) {
            if (!merged.has(item.id)) merged.set(item.id, item);
          }
        }
      }
    }
    const placements = [...merged.values()];
    // v6.9.1：优先走分槽接口，剧本收起时不会误删 presence 仍在显示的场景组
    if (this.host.controller.syncStageScene) {
      this.host.controller.syncStageScene('script', placements.length > 0 ? placements : null);
      return;
    }
    this.host.controller.syncStageProps?.(placements);
  }
}
