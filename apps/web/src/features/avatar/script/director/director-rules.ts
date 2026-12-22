/**
 * v3.0 剧本引擎 T0.3：Director 调度纯规则（从 director.ts 拆出守行数门禁）。
 * 只做门控/冷却/抢占/冲突判定与 cue 日志条目组装，不持有状态；随机与意图作用域由调用方注入。
 */
import {
  cueTrack,
  evaluateCondition,
  isDoNotDisturbHour,
  isM0IgnoredCue,
  type Scene,
  type ScriptTrack,
} from '@wbfm/shared/schemas';
import { sceneRandom } from '../random';
import {
  exclusiveTracks,
  intersects,
  toConditionContext,
  type ResolvedCue,
  type ScriptContext,
} from '../timeline';
import { createScenePlayIntentScope } from '../intent/cue-intents';
import type { CueLogEntry } from '../sink/contracts';
import type { ActivePlay } from '../runtime/play-state';

export type PlayConflictResolution = 'start' | 'queue' | 'preempt' | 'reject';

export function passesDirectorGate(scene: Scene, ctx: ScriptContext): boolean {
  if (scene.gating && !evaluateCondition(scene.gating, toConditionContext(ctx))) return false;
  // 对话/睡眠/背对只挡环境级，触摸与 P0 仍可响应
  if (scene.priority >= 2 && (ctx.busy || ctx.sleeping || ctx.faceAway)) return false;
  return true;
}

export function isDirectorInCooldown(
  scene: Scene,
  lastPlayedAt: ReadonlyMap<string, number>,
  time: number,
): boolean {
  const last = lastPlayedAt.get(scene.id);
  return last !== undefined && time - last < scene.cooldownMs;
}

export function isDirectorRepeatBlocked(
  scene: Scene,
  lastSceneId: string | null,
  consecutive: number,
): boolean {
  return lastSceneId === scene.id && consecutive >= 2;
}

/** 与当前独占轨道（body / world）冲突的活跃场景 */
export function selectConflictingPlays(
  active: readonly ActivePlay[],
  ownTracks: ReadonlySet<ScriptTrack>,
): ActivePlay[] {
  return active.filter((play) => intersects(exclusiveTracks(play.timeline), ownTracks));
}

/** 数值越小优先级越高；更低优先级不能抢占，同优先级进队列，never 直接拒绝 */
export function resolvePlayConflict(
  scene: Scene,
  conflicts: readonly ActivePlay[],
): PlayConflictResolution {
  if (conflicts.length === 0) return 'start';
  if (conflicts.some((play) => play.scene.interrupt === 'never')) return 'reject';
  if (conflicts.some((play) => play.scene.priority < scene.priority)) return 'reject';
  if (conflicts.some((play) => play.scene.priority === scene.priority)) return 'queue';
  return 'preempt';
}

/** 轨道门控与 cue 日志条目组装；返回 null 表示按 M0/勿扰/无效轨道忽略 */
export function buildCueLogEntry(
  play: ActivePlay,
  item: ResolvedCue,
  options: { allowSound: boolean; time: number },
): CueLogEntry | null {
  const { cue } = item;
  if (isM0IgnoredCue(cue) && !(options.allowSound && cue.kind === 'sound')) {
    console.warn('[ScriptDirector] M0 忽略 cue:', play.scene.id, cue.kind);
    return null;
  }
  const track = cueTrack(cue);
  if (!track) return null;
  // 勿扰/关闭台词只影响 voice 轨道，不阻断整场
  if (track === 'voice' && (!play.ctx.linesEnabled || isDoNotDisturbHour(play.ctx.hour, play.ctx.doNotDisturb))) {
    return null;
  }
  return { sceneId: play.scene.id, at: options.time, beatAt: item.at, track, cue };
}

/** 构造一次 play 的活动状态（确定性随机与意图作用域在此绑定） */
export function createActivePlay(params: {
  scene: Scene;
  ctx: ScriptContext;
  timeline: readonly ResolvedCue[];
  seed: number;
  playIndex: number;
  playSerial: number;
  startedAt: number;
}): ActivePlay {
  const { scene, ctx, timeline, seed, playIndex, playSerial, startedAt } = params;
  return {
    scene,
    ctx,
    startedAt,
    timeline,
    cursor: 0,
    random: sceneRandom(seed, scene.id, playIndex),
    intentScope: createScenePlayIntentScope(scene.id, playSerial),
    acts: scene.acts ?? [],
    nextAct: 0,
  };
}
