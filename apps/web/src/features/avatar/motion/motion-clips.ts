import * as THREE from 'three';
import { DEFAULT_MOTION_MOOD } from '@wbfm/shared/schemas';
import type { MotionEntry } from './motion-segments';

/**
 * 动作播放的小工具（由 MotionMixer / HoldMotionScheduler 共用，避免同段 action 起播逻辑重复）。
 */

/** Tap clip 单次播放的轨道名匹配模式（中英文都覆盖） */
const TAP_CLIP_PATTERNS = /tap|click|hit|touch|poke|点击|挥|摆/i;
/** Idle clip 循环播放的轨道名匹配模式（覆盖中文「默认」「待机N」） */
const IDLE_CLIP_PATTERNS = /idle|loop|standby|待\s*机|默认|待机\d|アイドル|ポーズ/i;

/** 模型内嵌 clip 里挑出的兜底 idle / tap */
export interface EmbeddedClips {
  idleClip: THREE.AnimationClip | null;
  tapClip: THREE.AnimationClip | null;
}

/** 上臂旋转跨度阈值（约 20°）：超过即视为 clip 自带手臂动画 */
const ARM_ANIMATED_RAD = 0.35;

/** clip 是否自带手臂动画；按 clip + 手臂节点名缓存，避免每帧扫轨道 */
const armAnimatedCache = new WeakMap<THREE.AnimationClip, Map<string, boolean>>();

/**
 * 判断 clip 的上臂是否有明显运动（挥手、伸展、走路摆臂）。
 * 自带手臂动画时，待机垂臂层不再叠加，否则会把举手动作压回垂手。
 *
 * `armNodes` 传模型归一化骨架的节点名：VRMA 转出的轨道名是
 * `Normalized_DEF-Left_arm.quaternion` 这类模型节点名，不再是 humanoid 词表，
 * 只按 `leftUpperArm` 匹配会漏判，导致垂臂/手指程序化动作叠在待机动作上。
 */
export function clipAnimatesArms(
  clip: THREE.AnimationClip,
  armNodes: readonly string[] = ['leftUpperArm', 'rightUpperArm'],
): boolean {
  const nodes = armNodes.length > 0 ? armNodes : ['leftUpperArm', 'rightUpperArm'];
  const key = nodes.join('|');
  let cache = armAnimatedCache.get(clip);
  if (!cache) {
    cache = new Map();
    armAnimatedCache.set(clip, cache);
  }
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const targets = new Set(nodes.map((node) => `${node}.quaternion`));
  let animated = false;
  for (const track of clip.tracks) {
    if (!targets.has(track.name)) continue;
    const values = track.values;
    const [x0, y0, z0, w0] = [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 0];
    for (let i = 4; i < values.length; i += 4) {
      const dot = Math.abs(
        x0 * (values[i] ?? 0) +
          y0 * (values[i + 1] ?? 0) +
          z0 * (values[i + 2] ?? 0) +
          w0 * (values[i + 3] ?? 0),
      );
      if (2 * Math.acos(Math.min(1, dot)) > ARM_ANIMATED_RAD) {
        animated = true;
        break;
      }
    }
    if (animated) break;
  }
  cache.set(key, animated);
  return animated;
}

/**
 * v7.14：clip 是否覆盖双上臂 quaternion 轨道（并不要求有摆动）。
 * 导入 VRMA/内嵌 clip 缺手臂轨道时，一旦压制垂臂层就会露出绑定 T-pose；
 * 点击动作池与垂臂让位判定用本函数，不把无臂条目交给一次性手势播放。
 */
export function clipCoversArms(
  clip: THREE.AnimationClip,
  armNodes: readonly string[] = ['leftUpperArm', 'rightUpperArm'],
): boolean {
  const nodes = armNodes.length >= 2 ? armNodes : ['leftUpperArm', 'rightUpperArm'];
  const tracks = new Set(clip.tracks.map((track) => track.name));
  return nodes.every((node) => tracks.has(`${node}.quaternion`));
}

/** 动作池为空时，从模型内嵌 AnimationClip 里挑 idle（名匹配或最长）与 tap（名匹配） */
export function selectEmbeddedClips(clips: THREE.AnimationClip[]): EmbeddedClips {
  if (clips.length === 0) return { idleClip: null, tapClip: null };
  const idleClip =
    clips.find((c) => IDLE_CLIP_PATTERNS.test(c.name)) ??
    [...clips].sort((a, b) => b.duration - a.duration)[0] ??
    null;
  const tapClip = clips.find((c) => TAP_CLIP_PATTERNS.test(c.name)) ?? null;
  return { idleClip, tapClip };
}

/** 把内嵌 idle clip 包成单段条目（动作池为空时避免整只走程序化姿态） */
export function embeddedSingleEntry(clip: THREE.AnimationClip): MotionEntry {
  return {
    key: null,
    clips: { single: clip },
    mood: DEFAULT_MOTION_MOOD,
    minRelationshipLevel: null,
    loopClip: clip,
  };
}

/** 条目池的全部 clip（去重；fit 采样用） */
export function allEntryClips(entries: MotionEntry[]): THREE.AnimationClip[] {
  const seen = new Set<THREE.AnimationClip>();
  for (const entry of entries) {
    for (const clip of Object.values(entry.clips)) {
      if (clip) seen.add(clip);
    }
  }
  return [...seen];
}

/** 起一个循环 action（reset + LoopRepeat + 权重 1 + play） */
export function startLoopAction(
  mixer: THREE.AnimationMixer,
  clip: THREE.AnimationClip,
): THREE.AnimationAction {
  const action = mixer.clipAction(clip);
  action.reset();
  action.setLoop(THREE.LoopRepeat, Infinity);
  action.setEffectiveWeight(1);
  action.play();
  return action;
}

/** 从 from 交叉淡入到新的循环 action；返回新 action */
export function crossFadeLoopAction(
  mixer: THREE.AnimationMixer,
  from: THREE.AnimationAction | null,
  clip: THREE.AnimationClip,
  duration: number,
  warp = false,
): THREE.AnimationAction {
  const action = startLoopAction(mixer, clip);
  if (from && from !== action) from.crossFadeTo(action, duration, warp);
  return action;
}

/** 播一次一次性 clip（LoopOnce + clampWhenFinished）；返回 action */
export function playOnceAction(
  mixer: THREE.AnimationMixer,
  clip: THREE.AnimationClip,
  from: THREE.AnimationAction | null,
  fade = 0.25,
): THREE.AnimationAction {
  const action = mixer.clipAction(clip);
  action.reset();
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.setEffectiveWeight(1);
  action.play();
  if (from && from !== action) from.crossFadeTo(action, fade, false);
  return action;
}
