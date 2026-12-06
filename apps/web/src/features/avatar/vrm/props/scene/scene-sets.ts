import { validatePerformanceRefs } from '@wbfm/shared/schemas';
import type { SceneSetItemSpec, SceneSetPreset, SceneSetSpec } from '@wbfm/shared/schemas';
import { PROPS, type PropRegistry } from '../prop-manifest';
import type { StagePropPlacement } from '../prop-asset';

/**
 * v6.8：场景组（SceneSet）。
 *
 * 一个场景组 = 一组已登记的 stage 道具 + 落点；行为触发时整组出现/收起。
 * 只补缺、不覆盖剧本 cue：`showScene` 逐个 `showProp`，不参与 `syncStage` 的整表替换。
 * v6.13 M1：内容包场景组通过 `registerSceneSets` 叠加到内置表（契约在 shared）。
 */

/** 兼容旧导入：类型统一由 shared 契约定义，避免两套 schema */
export type SceneSetItem = SceneSetItemSpec;
export type { SceneSetPreset, SceneSetSpec };

export const SCENE_SETS: Readonly<Record<string, SceneSetSpec>> = {
  'scene.desk-work': {
    id: 'scene.desk-work',
    presets: {
      // 桌宠窗 270×480：桌前站立，桌面在腰高；v6.18 与舞台对齐前移，避免贴近身体
      pet: [
        { id: 'desk', x: 0, y: 0, z: 0.36, rotationY: 0 },
        { id: 'laptop', x: 0, y: 0.955, z: 0.4, rotationY: 0, scale: 0.72 },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.33, rotationY: 0.18, scale: 0.9 },
      ],
      // 舞台：先按世界原点的单席演员摆放；v6.18 前移/外移，避免书桌/书架/灯贴身穿头
      stage: [
        { id: 'desk', x: 0, y: 0, z: 0.44, rotationY: 0, seat: 'center' },
        { id: 'laptop', x: 0, y: 0.955, z: 0.48, rotationY: 0, scale: 0.72, seat: 'center' },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.41, rotationY: 0.18, scale: 0.9, seat: 'center' },
      ],
    },
  },
  // v6.10：书房——桌 + 椅 + 书架 + 灯 + 纸
  'scene.study-room': {
    id: 'scene.study-room',
    presets: {
      pet: [
        { id: 'desk', x: 0, y: 0, z: 0.36, rotationY: 0 },
        { id: 'chair', x: 0.33, y: 0, z: 0.12, rotationY: -0.6, scale: 0.8 },
        { id: 'bookshelf', x: -0.4, y: 0, z: -0.02, rotationY: 0.4, scale: 0.5 },
        { id: 'lamp', x: -0.52, y: 0, z: -0.12, rotationY: 0.4 },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.33, rotationY: 0.18, scale: 0.9 },
      ],
      // 舞台：v6.18 桌/椅前移、书架与灯外移，避免贴身穿头
      stage: [
        { id: 'desk', x: 0, y: 0, z: 0.46, rotationY: 0, seat: 'center' },
        { id: 'chair', x: -0.38, y: 0, z: 0.06, rotationY: 0.5, scale: 0.9, seat: 'center' },
        { id: 'bookshelf', x: -0.82, y: 0, z: 0.3, rotationY: 0.4, seat: 'center' },
        { id: 'lamp', x: -0.9, y: 0, z: 0.04, rotationY: 0.4, seat: 'center' },
        { id: 'papers', x: -0.2, y: 0.955, z: 0.43, rotationY: 0.18, scale: 0.9, seat: 'center' },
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

/**
 * v6.13 M1：内容包场景组（运行时叠加）。
 * 加载期已用 shared 统一校验器检查引用；这里只做重复 id 的兜底拒绝。
 */
let packSceneSets: Readonly<Record<string, SceneSetSpec>> = {};

/** 注册内容包场景组；返回与内置冲突被拒绝的 id（同 id 重复注册幂等覆盖） */
export function registerSceneSets(specs: readonly SceneSetSpec[]): string[] {
  const rejected: string[] = [];
  const next: Record<string, SceneSetSpec> = { ...packSceneSets };
  for (const spec of specs) {
    if (SCENE_SETS[spec.id]) {
      rejected.push(spec.id);
      continue;
    }
    next[spec.id] = spec;
  }
  packSceneSets = next;
  return rejected;
}

/** 测试/换区重置内容包场景组 */
export function resetPackSceneSets(): void {
  packSceneSets = {};
}

/** 行为 → 场景组；只登记「整组出现/收起」的行为 */
export const BEHAVIOR_SCENES: Readonly<Record<string, string>> = {
  'behavior.work-focus': 'scene.desk-work',
};

/** 取某个预设的落点；未登记返回 null（内置优先，其次内容包） */
export function sceneSetFor(id: string, preset: SceneSetPreset): readonly SceneSetItem[] | null {
  const spec = SCENE_SETS[id] ?? packSceneSets[id];
  return spec?.presets[preset] ?? null;
}

/** v6.13 M2：已登记场景组 id（内置 + 运行时内容包），供生成期统一校验 */
export function sceneSetIds(): string[] {
  return [...Object.keys(SCENE_SETS), ...Object.keys(packSceneSets)];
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

/** 校验：复用 shared 统一校验器（道具存在且为 stage、实例键唯一、id 不冲突） */
export function validateSceneSet(spec: SceneSetSpec, registry: PropRegistry = PROPS): string[] {
  return validatePerformanceRefs(
    { sceneSets: [spec] },
    { props: registry, sceneSets: [], guests: [], models: [] },
  ).map((problem) => `${spec.id}: ${problem.reason}`);
}
