import { PROPS, type PropRegistry } from '../prop-manifest';
import type { StagePropPlacement } from '../prop-asset';

/**
 * v6.8：场景组（SceneSet）。
 *
 * 一个场景组 = 一组已登记的 stage 道具 + 落点；行为触发时整组出现/收起。
 * 只补缺、不覆盖剧本 cue：`showScene` 逐个 `showProp`，不参与 `syncStage` 的整表替换。
 */

export type SceneSetPreset = 'pet' | 'stage';

export interface SceneSetItem {
  id: string;
  /** 世界坐标（米）；y 为道具底部 */
  x: number;
  y: number;
  z: number;
  rotationY: number;
  scale?: number;
}

export interface SceneSetSpec {
  id: string;
  /** 不同窗口/舞台的摆放预设；缺省表示该场景不支持这个预设 */
  presets: Partial<Record<SceneSetPreset, readonly SceneSetItem[]>>;
}

export const SCENE_SETS: Readonly<Record<string, SceneSetSpec>> = {
  'scene.desk-work': {
    id: 'scene.desk-work',
    presets: {
      // 桌宠窗 270×480：桌前站立，桌面在腰高，笔记本与纸张落在桌面上
      pet: [
        { id: 'desk', x: 0, y: 0, z: 0.3, rotationY: 0 },
        { id: 'laptop', x: 0, y: 0.955, z: 0.34, rotationY: 0, scale: 0.72 },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.27, rotationY: 0.18, scale: 0.9 },
      ],
      // 舞台：先按世界原点的单席演员摆放；v6.9 接每席锚点后再偏移
      stage: [
        { id: 'desk', x: 0, y: 0, z: 0.36, rotationY: 0 },
        { id: 'laptop', x: 0, y: 0.955, z: 0.4, rotationY: 0, scale: 0.72 },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.33, rotationY: 0.18, scale: 0.9 },
      ],
    },
  },
};

/** 行为 → 场景组；只登记「整组出现/收起」的行为 */
export const BEHAVIOR_SCENES: Readonly<Record<string, string>> = {
  'behavior.work-focus': 'scene.desk-work',
};

/** 取某个预设的落点；未登记返回 null */
export function sceneSetFor(id: string, preset: SceneSetPreset): readonly SceneSetItem[] | null {
  return SCENE_SETS[id]?.presets[preset] ?? null;
}

/** 行为对应的场景组 id；无映射返回 null */
export function sceneSetIdForBehavior(behavior: string): string | null {
  return BEHAVIOR_SCENES[behavior] ?? null;
}

/** 场景组 → `syncStage` 需要的摆放入参；未登记返回 null */
export function scenePlacements(
  id: string,
  preset: SceneSetPreset,
): readonly StagePropPlacement[] | null {
  const items = sceneSetFor(id, preset);
  if (!items) return null;
  return items.map((item) => ({
    id: item.id,
    x: item.x,
    y: item.y,
    z: item.z,
    rotationY: item.rotationY,
    scale: item.scale ?? 1,
  }));
}

/** 校验：组内道具必须存在且为 stage；返回问题列表（空 = 通过） */
export function validateSceneSet(spec: SceneSetSpec, registry: PropRegistry = PROPS): string[] {
  const problems: string[] = [];
  for (const [preset, items] of Object.entries(spec.presets)) {
    if (!items || items.length === 0) {
      problems.push(`${spec.id}.${preset}: 空场景组`);
      continue;
    }
    for (const item of items) {
      const prop = registry[item.id];
      if (!prop) problems.push(`${spec.id}.${preset}: 未登记道具 ${item.id}`);
      else if (prop.kind !== 'stage') problems.push(`${spec.id}.${preset}: ${item.id} 不是 stage 道具`);
    }
  }
  if (problems.length === 0 && Object.keys(spec.presets).length === 0) {
    problems.push(`${spec.id}: 没有任何预设`);
  }
  return problems;
}
