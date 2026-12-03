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
  /** 资产 id（prop-manifest） */
  id: string;
  /** v6.10：实例键；同一道具放多件时必填，缺省=资产 id */
  key?: string;
  /** v6.10：舞台预设下按演员席位锚定 */
  seat?: 'left' | 'center' | 'right';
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
      // 舞台：先按世界原点的单席演员摆放；v6.10 起舞台按席锚点偏移
      stage: [
        { id: 'desk', x: 0, y: 0, z: 0.36, rotationY: 0, seat: 'center' },
        { id: 'laptop', x: 0, y: 0.955, z: 0.4, rotationY: 0, scale: 0.72, seat: 'center' },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.33, rotationY: 0.18, scale: 0.9, seat: 'center' },
      ],
    },
  },
  // v6.10：书房——桌 + 椅 + 书架 + 灯 + 纸
  'scene.study-room': {
    id: 'scene.study-room',
    presets: {
      pet: [
        { id: 'desk', x: 0, y: 0, z: 0.3, rotationY: 0 },
        { id: 'chair', x: 0.33, y: 0, z: 0.12, rotationY: -0.6, scale: 0.8 },
        { id: 'bookshelf', x: -0.4, y: 0, z: -0.02, rotationY: 0.4, scale: 0.5 },
        { id: 'lamp', x: -0.46, y: 0, z: -0.12, rotationY: 0.4 },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.27, rotationY: 0.18, scale: 0.9 },
      ],
      stage: [
        { id: 'desk', x: 0, y: 0, z: 0.36, rotationY: 0, seat: 'center' },
        { id: 'chair', x: 0, y: 0, z: 0.16, rotationY: Math.PI, scale: 0.9, seat: 'center' },
        { id: 'bookshelf', x: -0.55, y: 0, z: 0.1, rotationY: 0.4, seat: 'center' },
        { id: 'lamp', x: -0.62, y: 0, z: -0.05, rotationY: 0.4, seat: 'center' },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.33, rotationY: 0.18, scale: 0.9, seat: 'center' },
      ],
    },
  },
  // v6.10：客厅——沙发 + 地毯 + 绿植 + 边桌
  'scene.living-room': {
    id: 'scene.living-room',
    presets: {
      pet: [
        { id: 'sofa', x: -0.05, y: 0, z: 0.12, rotationY: 0.25, scale: 0.45 },
        { id: 'rug', x: 0, y: 0, z: 0.3, rotationY: 0, scale: 0.5 },
        { id: 'plant', x: 0.38, y: 0, z: 0.12, rotationY: 0 },
        { id: 'table', x: 0.12, y: 0, z: 0.28, rotationY: -0.2, scale: 0.7 },
      ],
      stage: [
        { id: 'sofa', x: -0.1, y: 0, z: 0.3, rotationY: 0.15, seat: 'center' },
        { id: 'rug', x: 0, y: 0, z: 0.35, rotationY: 0, seat: 'center' },
        { id: 'plant', x: 0.55, y: 0, z: 0.15, rotationY: 0, seat: 'center' },
        { id: 'table', x: 0.15, y: 0, z: 0.32, rotationY: -0.2, seat: 'center' },
      ],
    },
  },
  // v6.10：会议室——桌 + 白板 + 两把椅子 + 投影幕（验证同 id 多实例）
  'scene.meeting-room': {
    id: 'scene.meeting-room',
    presets: {
      pet: [
        { id: 'table', x: 0, y: 0, z: 0.32, rotationY: 0, scale: 0.75 },
        { id: 'whiteboard', x: -0.26, y: 0, z: 0.02, rotationY: 0.5, scale: 0.45 },
        { id: 'chair', key: 'chair-left', x: -0.3, y: 0, z: 0.18, rotationY: 0.4, scale: 0.6 },
        { id: 'chair', key: 'chair-right', x: 0.34, y: 0, z: 0.18, rotationY: -0.4, scale: 0.6 },
        { id: 'projector-screen', x: 0, y: 0, z: 0.5, rotationY: Math.PI, scale: 0.35 },
      ],
      stage: [
        { id: 'table', x: 0, y: 0, z: 0.4, rotationY: 0, seat: 'center' },
        { id: 'whiteboard', x: -0.5, y: 0, z: 0.15, rotationY: 0.5, seat: 'center' },
        { id: 'chair', key: 'chair-left', x: -0.35, y: 0, z: 0.2, rotationY: 0.4, seat: 'center' },
        { id: 'chair', key: 'chair-right', x: 0.35, y: 0, z: 0.2, rotationY: -0.4, seat: 'center' },
        { id: 'projector-screen', x: 0, y: 0, z: 0.55, rotationY: Math.PI, seat: 'center' },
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
    id: item.key ?? item.id,
    prop: item.id,
    ...(item.seat ? { seat: item.seat } : {}),
    x: item.x,
    y: item.y,
    z: item.z,
    rotationY: item.rotationY,
    scale: item.scale ?? 1,
  }));
}

/** 校验：组内道具必须存在且为 stage、实例键不重复；返回问题列表（空 = 通过） */
export function validateSceneSet(spec: SceneSetSpec, registry: PropRegistry = PROPS): string[] {
  const problems: string[] = [];
  for (const [preset, items] of Object.entries(spec.presets)) {
    if (!items || items.length === 0) {
      problems.push(`${spec.id}.${preset}: 空场景组`);
      continue;
    }
    const keys = new Set<string>();
    for (const item of items) {
      const prop = registry[item.id];
      if (!prop) problems.push(`${spec.id}.${preset}: 未登记道具 ${item.id}`);
      else if (prop.kind !== 'stage') problems.push(`${spec.id}.${preset}: ${item.id} 不是 stage 道具`);
      const key = item.key ?? item.id;
      if (keys.has(key)) problems.push(`${spec.id}.${preset}: 实例键重复 ${key}`);
      keys.add(key);
    }
  }
  if (problems.length === 0 && Object.keys(spec.presets).length === 0) {
    problems.push(`${spec.id}: 没有任何预设`);
  }
  return problems;
}
