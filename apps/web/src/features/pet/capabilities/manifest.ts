/**
 * v6.3 M0：桌宠能力清单的运行时构建（真实注册表 → 只读清单）。
 *
 * 这是「清单与注册表一致」的唯一出口：M3 的 `GET /api/pet/capabilities`
 * 与工具 `pet_capabilities` 都从这里取，避免各处手抄 id。
 */

import {
  CAMERA_RIG_VIEWS,
  DEFAULT_MOVE_DURATION_MS,
  EXPRESSION_TAGS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  STAGE_LIGHTING_RIGS,
  STAGE_SLOT_POINTS,
  buildPetCapabilityManifest,
  compilePerformanceScore,
  type CameraPreset,
  type Cue,
  type PetCapabilityManifest,
  type Scene,
  type StageLightingPreset,
} from '@wbfm/shared/schemas';
import { MOTIONS, POSES } from '@wbfm/motion';
import { BUILT_IN_SCENES, PROPS, type PropSpec } from '@/features/avatar/registry';
import { planPetScene } from '../stage/directive/scene';

/** 场戏计划时长：编译期总时长与末拍取大，兜底 1s（至少能看见一次反馈） */
export function sceneDurationMs(scene: Scene): number {
  const compiled = compilePerformanceScore(scene).durationMs;
  const lastBeat = scene.beats[scene.beats.length - 1]?.at ?? 0;
  return Math.max(1_000, compiled, lastBeat);
}

function collectCueProps(cues: readonly Cue[], out: Set<string>): void {
  for (const cue of cues) {
    if (cue.kind === 'prop') {
      out.add(cue.prop);
      if (cue.pair) {
        out.add(cue.pair.base);
        out.add(cue.pair.on);
      }
      continue;
    }
    if (cue.kind === 'branch') {
      collectCueProps(cue.then, out);
      collectCueProps(cue.else ?? [], out);
    }
  }
}

/** 场戏用到的道具 id（去重保序）；是否存在由清单构建统一校验 */
export function scenePropIds(scene: Scene): string[] {
  const ids = new Set<string>();
  for (const beat of scene.beats) collectCueProps([beat.cue], ids);
  return [...ids];
}

function propInput(spec: PropSpec) {
  return {
    id: spec.id,
    kind: spec.kind,
    license: spec.license,
    hand: spec.hand,
    restY: spec.restY,
    topY: spec.topY,
    placeOffset: spec.placeOffset,
    use: spec.usePose,
    ...(spec.seat ? { seat: true } : {}),
  };
}

let cached: PetCapabilityManifest | null = null;

const PLAYABLE_MOTIONS = new Set(MOTIONS.map((motion) => motion.id));
const PLAYABLE_POSES = new Set(POSES.map((pose) => pose.id));
const PLAYABLE_PROPS = new Set(Object.keys(PROPS));
const PLAYABLE_EXPRESSIONS = new Set<string>(EXPRESSION_TAGS);
const PLAYABLE_CAMERAS = new Set<string>(Object.keys(CAMERA_RIG_VIEWS));
const PLAYABLE_LIGHTING = new Set<string>(Object.keys(STAGE_LIGHTING_RIGS));

/** 计划里引用了清单外能力 → 这场戏不可由桌宠执行 */
function planHasMissingCapability(
  plan: ReturnType<typeof planPetScene>,
  playableMotions: ReadonlySet<string>,
): boolean {
  return plan.steps.some(({ directive }) => {
    switch (directive.kind) {
      case 'motion':
        return !playableMotions.has(directive.id);
      case 'pose':
        return !PLAYABLE_POSES.has(directive.id);
      case 'prop':
        return !PLAYABLE_PROPS.has(directive.prop);
      case 'expression':
        return !PLAYABLE_EXPRESSIONS.has(directive.tag);
      case 'camera':
        return !PLAYABLE_CAMERAS.has(directive.preset);
      case 'lighting':
        return !PLAYABLE_LIGHTING.has(directive.preset);
      default:
        return false;
    }
  });
}

function scenePlayableWith(scene: Scene, playableMotions: ReadonlySet<string>): boolean {
  if (sceneDurationMs(scene) > PET_PERFORMANCE_MAX_SEQUENCE_MS) return false;
  const plan = planPetScene(scene, { translate: () => '台词' });
  if (plan.steps.length === 0) return false;
  return !planHasMissingCapability(plan, playableMotions);
}

/** v6.4 M4：清单只列桌宠能演出来的场戏（不超过 sequence 上限、至少一步、能力齐全） */
export function isPetPlayableScene(scene: Scene): boolean {
  return scenePlayableWith(scene, PLAYABLE_MOTIONS);
}

/**
 * 按当前可用动作集合生成场戏清单条目。
 * 动态清单传入「程序化动作 + 当前 rig 目录 VRMA」，使引用 vrma:* 的场戏也能进入清单；
 * 静态清单沿用默认程序化动作集合。
 */
export function getPetPlayableSceneEntries(
  playableMotions: ReadonlySet<string> = PLAYABLE_MOTIONS,
): Array<{ id: string; durationMs: number; props: string[] }> {
  return BUILT_IN_SCENES
    .filter((scene) => scenePlayableWith(scene, playableMotions))
    .map((scene) => ({
      id: scene.id,
      durationMs: sceneDurationMs(scene),
      props: scenePropIds(scene),
    }));
}

/** 构建并缓存清单；注册表漂移（重复 id、场戏引用未知道具）会在首次调用时抛错 */
export function getPetCapabilityManifest(): PetCapabilityManifest {
  if (cached) return cached;
  cached = buildPetCapabilityManifest({
    motions: MOTIONS.map((motion) => ({
      id: motion.id,
      durationMs: motion.durationMs,
      loop: motion.loop ?? false,
      source: 'builtin' as const,
    })),
    poses: POSES.map((pose) => pose.id),
    expressions: EXPRESSION_TAGS,
    props: Object.values(PROPS).map(propInput),
    // v6.4 M4：长演出模板/纯跳过场戏不进入桌宠能力清单
    scenes: getPetPlayableSceneEntries(),
    stage: {
      camera: Object.keys(CAMERA_RIG_VIEWS) as CameraPreset[],
      lighting: Object.keys(STAGE_LIGHTING_RIGS) as StageLightingPreset[],
      slots: Object.keys(STAGE_SLOT_POINTS),
      defaultMoveDurationMs: DEFAULT_MOVE_DURATION_MS,
    },
  });
  return cached;
}
