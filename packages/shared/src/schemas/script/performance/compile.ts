/**
 * v6.0 M0：剧本 beats → 演出谱（纯函数）。
 *
 * 时间语义与 Director 的 flattenTimeline 保持一致：
 * - 顶层 wait 不移动后续 beat（只计入总时长）；
 * - branch 内的 wait 作为同层后续 cue 的偏移；
 * - branch 需要条件上下文，缺省时记录一条 ignored 而不是猜测分支。
 */

import { evaluateCondition, type ConditionContext } from '../conditions';
import type { Cue } from '../cues';
import { directorCues } from '../scene/director';
import { sceneSchemaVersion, type Scene } from '../scene';
import { degradeCue, type PerformanceBackend } from './degrade';
import { resolveSceneLighting } from './stage/lighting';
import { isCueAllowedForShowType } from './content';
import type { PerformanceScore } from './score';
import { expandSequence } from './sequence';

export interface CompilePerformanceOptions {
  /** 缺省按 VRM 小剧场（最完整能力） */
  backend?: PerformanceBackend;
  /** 展开 branch 所需状态；缺省时不展开分支 */
  condition?: ConditionContext;
}

function durationOf(cue: Cue): number {
  switch (cue.kind) {
    case 'sequence':
      return cue.totalMs;
    case 'move':
    case 'camera':
      return cue.durationMs ?? 0;
    case 'scale':
      return cue.durationMs ?? 800;
    case 'wait':
      return cue.ms;
    case 'expression':
    case 'look':
      return cue.holdMs ?? 0;
    case 'line':
      return cue.ms ?? 0;
    default:
      return 0;
  }
}

/** 编译一场戏；总是返回结构完整的演出谱（非法 cue 只会被记录） */
export function compilePerformanceScore(
  scene: Scene,
  options: CompilePerformanceOptions = {},
): PerformanceScore {
  const backend = options.backend ?? 'vrm';
  const showType = scene.showType ?? 'dialogue';
  const score: PerformanceScore = {
    sceneId: scene.id,
    schemaVersion: sceneSchemaVersion(scene),
    showType,
    lighting: resolveSceneLighting(showType, scene.stage?.lighting),
    durationMs: 0,
    tracks: { body: [], space: [], props: [], camera: [], audio: [], face: [], lines: [] },
    ignored: [],
  };

  const ignored = (at: number, kind: string, reason: string): void => {
    score.ignored.push({ at, kind, reason });
  };

  const appendToTracks = (at: number, cue: Cue): void => {
    switch (cue.kind) {
      case 'pose':
      case 'gesture':
      case 'motion':
      case 'behavior':
      case 'sequence':
      case 'scale':
        score.tracks.body.push({ at, cue });
        return;
      case 'move':
        score.tracks.space.push({ at, cue });
        return;
      case 'prop':
        score.tracks.props.push({ at, cue });
        return;
      case 'camera':
        score.tracks.camera.push({ at, cue });
        return;
      case 'sound':
        score.tracks.audio.push({ at, cue });
        return;
      case 'expression':
      case 'look':
        score.tracks.face.push({ at, cue });
        return;
      case 'line':
      case 'speak':
        score.tracks.lines.push({ at, cue });
        return;
      case 'effect':
        ignored(at, cue.kind, 'v6.0 演出谱暂未定义灯光轨道');
        return;
      case 'emit':
        ignored(at, cue.kind, '事件 cue 不进入演出谱');
        return;
      case 'wait':
      case 'branch':
        return;
    }
  };

  const appendCue = (at: number, cue: Cue): void => {
    // v6.1 L5：声明了 ShowType 的剧本按子集收敛；旧剧本没有类型，保持全能力
    if (
      cue.kind !== 'wait' &&
      scene.showType !== undefined &&
      !isCueAllowedForShowType(cue.kind, scene.showType)
    ) {
      ignored(at, cue.kind, `showType ${scene.showType} 不开放 ${cue.kind}`);
      return;
    }
    score.durationMs = Math.max(score.durationMs, at + durationOf(cue));
    if (cue.kind === 'wait') return;
    if (cue.kind === 'sequence') {
      const result = degradeCue(cue, backend);
      if (!result.cue) {
        ignored(at, cue.kind, result.reason ?? `${backend} 忽略 sequence`);
        return;
      }
      if (result.cue !== cue) {
        ignored(at, cue.kind, result.reason ?? 'sequence 已降级');
        appendToTracks(at, result.cue);
        return;
      }
      for (const step of expandSequence(cue, at)) appendCue(step.at, step.cue);
      return;
    }
    if (cue.kind === 'branch') {
      if (!options.condition) {
        ignored(at, cue.kind, '缺少条件上下文，未展开 branch');
        return;
      }
      const branch = evaluateCondition(cue.if, options.condition) ? cue.then : (cue.else ?? []);
      appendList(at, branch);
      return;
    }
    const result = degradeCue(cue, backend);
    if (!result.cue) {
      ignored(at, cue.kind, result.reason ?? `${backend} 忽略该 cue`);
      return;
    }
    if (result.cue !== cue) ignored(at, cue.kind, result.reason ?? '已降级');
    appendToTracks(at, result.cue);
  };

  const appendList = (at: number, cues: readonly Cue[]): void => {
    let offset = 0;
    for (const cue of cues) {
      if (cue.kind === 'wait') {
        offset += cue.ms;
        score.durationMs = Math.max(score.durationMs, at + offset);
        continue;
      }
      appendCue(at + offset, cue);
    }
  };

  // v6.16 M0：导演轨道与 beats 合并为同一条时间轴（同 at 时 beats 优先）
  const entries = [
    ...scene.beats.map((beat) => ({ at: beat.at, cue: beat.cue, order: 0 })),
    ...directorCues(scene.director).map((item) => ({ at: item.at, cue: item.cue, order: 1 })),
  ].sort((a, b) => a.at - b.at || a.order - b.order);
  for (const item of entries) appendCue(item.at, item.cue);
  return score;
}
