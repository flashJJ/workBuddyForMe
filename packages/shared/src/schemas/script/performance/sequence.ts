/**
 * v6.0 M1：动作段落展开（纯函数）。
 *
 * Director 与演出谱编译器共用同一套展开规则：
 * - 每个步骤只产生一个身体 cue（motion / pose / gesture / behavior 四选一）；
 * - 纯 wait 步骤不产生 cue，只影响总时长；
 * - 步骤时间以 sequence 起点为基准累加。
 */

import type { Cue, SequenceCue, SequenceStep } from '../cues';

export interface ExpandedSequenceStep {
  at: number;
  cue: Cue;
}

function stepCue(step: SequenceStep, actor?: string): Cue | null {
  const withActor = <T extends Cue>(cue: T): T => (actor ? { ...cue, actor } : cue);
  if (step.motion) {
    const cue: Extract<Cue, { kind: 'motion' }> = { kind: 'motion', motion: step.motion };
    if (step.fadeMs !== undefined) cue.fadeMs = step.fadeMs;
    if (step.direction !== undefined) cue.direction = step.direction;
    return withActor(cue);
  }
  if (step.pose) {
    const cue: Extract<Cue, { kind: 'pose' }> = { kind: 'pose', preset: step.pose };
    if (step.fadeMs !== undefined) cue.fadeMs = step.fadeMs;
    return withActor(cue);
  }
  if (step.gesture) {
    const cue: Extract<Cue, { kind: 'gesture' }> = { kind: 'gesture', gesture: step.gesture };
    if (step.intensity !== undefined) cue.intensity = step.intensity;
    return withActor(cue);
  }
  if (step.behavior) return withActor({ kind: 'behavior', behavior: step.behavior });
  return null;
}

/** 把 sequence 展开为按时间排序的身体 cue；wait 步骤只占时间不产生 cue */
export function expandSequence(cue: SequenceCue, baseAt = 0): ExpandedSequenceStep[] {
  const out: ExpandedSequenceStep[] = [];
  for (const step of cue.steps) {
    const body = stepCue(step, cue.actor);
    if (body) out.push({ at: baseAt + step.at, cue: body });
  }
  return out;
}
