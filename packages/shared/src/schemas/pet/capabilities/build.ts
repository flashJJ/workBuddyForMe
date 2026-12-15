/**
 * v6.3 M0：能力清单构建（注册表数据 → 只读清单）。
 *
 * 输入全部来自真实注册表，构建时不允许猜测；注册表漂移
 * （重复 id、场戏引用未知道具）会在 parse 阶段直接抛错。
 */

import { EXPRESSION_TAGS, type ExpressionTag } from '../../emotion/expression';
import type { CameraPreset } from '../../script/cues/contracts';
import type { StageLightingPreset } from '../../script/show';
import {
  PET_PERFORMANCE_MAX_CALLS_PER_TURN,
  PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_PERFORMANCE_SAY_MAX_CHARS,
  PET_PERFORMANCE_SAY_MAX_DURATION_MS,
} from '../performance';
import {
  PET_CAPABILITY_MANIFEST_VERSION,
  petCapabilityManifestSchema,
  type PetCapabilityManifest,
  type PetCapabilitySource,
} from './schema';

export interface PetCapabilityMotionInput {
  id: string;
  durationMs: number;
  loop?: boolean;
  source?: PetCapabilitySource;
}

export interface PetCapabilityPropInput {
  id: string;
  kind: 'hand' | 'stage';
  license?: string;
  hand?: 'left' | 'right' | 'both';
  restY?: number;
  topY?: number;
  placeOffset?: readonly [number, number];
  use?: string;
  /** 带入座锚点的场景座椅 */
  seat?: boolean;
}

export interface PetCapabilitySceneInput {
  id: string;
  durationMs: number;
  props?: readonly string[];
}

/** 清单输入：全部来自真实注册表 */
export interface PetCapabilitySources {
  /** 仅当前实例动态清单显式传入；静态注册表清单保持 undefined。 */
  rig?: 'vrm0' | 'vrm1' | 'live2d' | null;
  motions: readonly PetCapabilityMotionInput[];
  poses: readonly string[];
  expressions?: readonly ExpressionTag[];
  props: readonly PetCapabilityPropInput[];
  scenes: readonly PetCapabilitySceneInput[];
  stage: {
    camera: readonly CameraPreset[];
    lighting: readonly StageLightingPreset[];
    slots: readonly string[];
    defaultMoveDurationMs: number;
  };
  say?: {
    maxChars?: number;
    maxDurationMs?: number;
    expressions?: readonly ExpressionTag[];
  };
}

/** 构建清单；注册表漂移（重复 id、场戏引用未知道具）直接抛错 */
export function buildPetCapabilityManifest(sources: PetCapabilitySources): PetCapabilityManifest {
  const expressions = [...(sources.expressions ?? EXPRESSION_TAGS)];
  const payload = {
    version: PET_CAPABILITY_MANIFEST_VERSION,
    ...(sources.rig !== undefined ? { rig: sources.rig } : {}),
    motions: sources.motions.map((motion) => ({
      id: motion.id,
      durationMs: motion.durationMs,
      loop: motion.loop ?? false,
      source: motion.source ?? ('builtin' as const),
    })),
    poses: [...sources.poses],
    expressions,
    props: sources.props.map((prop) => ({
      id: prop.id,
      kind: prop.kind,
      license: prop.license,
      hand: prop.hand,
      restY: prop.restY,
      topY: prop.topY,
      placeOffset: prop.placeOffset ? [prop.placeOffset[0], prop.placeOffset[1]] : undefined,
      use: prop.use,
      ...(prop.seat ? { seat: true } : {}),
    })),
    scenes: sources.scenes.map((scene) => ({
      id: scene.id,
      durationMs: scene.durationMs,
      props: [...(scene.props ?? [])],
    })),
    stage: {
      camera: [...sources.stage.camera],
      lighting: [...sources.stage.lighting],
      slots: [...sources.stage.slots],
      defaultMoveDurationMs: sources.stage.defaultMoveDurationMs,
    },
    say: {
      maxChars: sources.say?.maxChars ?? PET_PERFORMANCE_SAY_MAX_CHARS,
      maxDurationMs: sources.say?.maxDurationMs ?? PET_PERFORMANCE_SAY_MAX_DURATION_MS,
      expressions: [...(sources.say?.expressions ?? expressions)],
    },
    limits: {
      maxSequenceMs: PET_PERFORMANCE_MAX_SEQUENCE_MS,
      maxSequenceItems: PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
      maxCallsPerTurn: PET_PERFORMANCE_MAX_CALLS_PER_TURN,
    },
  };
  return petCapabilityManifestSchema.parse({ ...payload, digest: capabilityDigest(payload) });
}

/** FNV-1a 32 位：确定性、无依赖；只对内容取指纹，不含生成时间 */
function capabilityDigest(payload: unknown): string {
  const text = JSON.stringify(payload);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
