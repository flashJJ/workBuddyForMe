/**
 * P8.1：剧本原语注册表（生成器与运行时校验共用）。
 *
 * 只导出 id 目录，不持有状态：
 * - 生成器侧：作为 LLM 的受限 schema 白名单（AI 只能引用这里列出的 id）；
 * - 运行时侧：`validation/validate.ts` 用同一套集合清洗 cue，避免两处漂移。
 *
 * 新增 pose/motion/behavior/prop 时，只要进各自注册表，这里自动生效。
 * v6.13 M3：场景组与客串角色卡同样来自运行时注册表（内置 + 内容包），
 * 提示词不再手写白名单。
 */
import { BUILTIN_VRM_MODELS } from '@wbfm/shared/constants';
import {
  CAMERA_PRESETS,
  DIRECTOR_PROMPT_SCALE,
  DIRECTOR_TEMPOS,
  EXPRESSION_TAGS,
  PET_LINE_POOLS,
  SCRIPT_BGM_IDS,
  SCRIPT_GESTURES,
  SCRIPT_LOOK_TARGETS,
} from '@wbfm/shared/schemas';
import { DEFAULT_MOTION_CONTENT, type MotionContent } from '../../animation';
import { AVATAR_MODELS } from '../../ui/avatar-models';
import { PROPS, type PropRegistry } from '../../vrm/props/prop-manifest';
import { guestCard, guestCardIds } from '../../vrm/props/scene/guest-cards';
import { sceneSetIds } from '../../vrm/props/scene/scene-sets';
import { BUILTIN_POSE_PRESETS } from '../adapters/vrm-adapter';

export interface ScriptPropPrimitive {
  id: string;
  kind: 'hand' | 'stage';
}

/** v6.13 M3：客串角色卡（内容包 guests.json）；生成器与校验共用 */
export interface ScriptGuestPrimitive {
  id: string;
  model: string;
  name?: string;
}

/** 生成器可直接序列化的白名单目录 */
export interface ScriptPrimitiveCatalog {
  /** L1 姿势注册表 id（pose.*） */
  poses: readonly string[];
  /** pose cue 可用的预设 id（squash / stand / sit-sill…） */
  posePresets: readonly string[];
  /** 内部 L2 动作 id（motion.*）；VRMA 走 `motion:<fileRef>`，不在此列 */
  motions: readonly string[];
  /** L3 行为 id（behavior.*） */
  behaviors: readonly string[];
  expressions: readonly string[];
  gestures: readonly string[];
  lookTargets: readonly string[];
  linePools: readonly string[];
  props: readonly ScriptPropPrimitive[];
  /** v6.9：场景组 id（scene.*）；v6.13 M3 起由注册表（内置 + 内容包）派生 */
  scenes: readonly string[];
  /** v6.13 M3：客串角色卡 id + 模型（内容包 guests.json） */
  guests: readonly ScriptGuestPrimitive[];
  /** v6.13 M3：客串可用形象（内置 VRM + 内置 Live2D） */
  guestModels: readonly string[];
  /** v6.16 M3：导演轨道目录（camera-plan/曲目/缩放区间由注册表派生） */
  director: {
    cameraPresets: readonly string[];
    tempos: readonly string[];
    bgmTracks: readonly string[];
    scale: { min: number; max: number; minDurationMs: number; maxDurationMs: number };
  };
}

/** v6.13 M3：客串可用形象单一来源（生成提示词与引用校验共用） */
export function guestModelIds(): string[] {
  return [...BUILTIN_VRM_MODELS.map((model) => model.modelId), ...Object.keys(AVATAR_MODELS)];
}

/** v3.1：从内容快照派生白名单；默认快照 = 内置静态表 */
export function createScriptPrimitives(
  content: MotionContent = DEFAULT_MOTION_CONTENT,
  props: PropRegistry = PROPS,
): ScriptPrimitiveCatalog {
  return {
    poses: content.poses.map((pose) => pose.id),
    posePresets: Object.keys(BUILTIN_POSE_PRESETS),
    motions: content.motions.map((motion) => motion.id),
    behaviors: content.behaviors.map((behavior) => behavior.id),
    expressions: [...EXPRESSION_TAGS],
    gestures: [...SCRIPT_GESTURES],
    lookTargets: [...SCRIPT_LOOK_TARGETS],
    linePools: Object.keys(PET_LINE_POOLS),
    props: Object.entries(props).map(([id, spec]) => ({ id, kind: spec.kind })),
    scenes: sceneSetIds(),
    guests: guestCardIds().flatMap((id) => {
      const card = guestCard(id);
      return card ? [{ id, model: card.model, ...(card.name ? { name: card.name } : {}) }] : [];
    }),
    guestModels: guestModelIds(),
    director: {
      cameraPresets: [...CAMERA_PRESETS],
      tempos: [...DIRECTOR_TEMPOS],
      bgmTracks: [...SCRIPT_BGM_IDS],
      scale: { ...DIRECTOR_PROMPT_SCALE },
    },
  };
}

export const SCRIPT_PRIMITIVES: ScriptPrimitiveCatalog = createScriptPrimitives();

/** 运行时校验用的集合视图；presets 可追加调用方的自定义预设 */
export interface ScriptPrimitiveSets {
  poses: ReadonlySet<string>;
  presets: ReadonlySet<string>;
  motions: ReadonlySet<string>;
  behaviors: ReadonlySet<string>;
  expressions: ReadonlySet<string>;
  gestures: ReadonlySet<string>;
  lookTargets: ReadonlySet<string>;
  pools: ReadonlySet<string>;
  props: ReadonlyMap<string, 'hand' | 'stage'>;
  scenes: ReadonlySet<string>;
}

export function createScriptPrimitiveSets(
  extraPresets: readonly string[] = [],
  content?: MotionContent,
  props: PropRegistry = PROPS,
): ScriptPrimitiveSets {
  // 每次按当前注册表派生：内容包注册的场景组/道具无需刷新模块常量即可生效
  const catalog = createScriptPrimitives(content, props);
  return {
    poses: new Set(catalog.poses),
    presets: new Set([...catalog.posePresets, ...extraPresets]),
    motions: new Set(catalog.motions),
    behaviors: new Set(catalog.behaviors),
    expressions: new Set(catalog.expressions),
    gestures: new Set(catalog.gestures),
    lookTargets: new Set(catalog.lookTargets),
    pools: new Set(catalog.linePools),
    props: new Map(catalog.props.map((prop) => [prop.id, prop.kind])),
    scenes: new Set(catalog.scenes),
  };
}
