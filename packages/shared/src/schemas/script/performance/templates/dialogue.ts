/**
 * v6.0 M4：对话剧模板。
 *
 * 台词按 cast 轮换发言，每句配表情 + 手势；中段走位、三次镜头切换。
 * 多人时主角靠近对手并对视；单人回 center 面向镜头。
 * v6.0 M5：所有表演 cue 都带 actor，舞台可据此派给对应角色。
 */

import type { Beat, Scene } from '../../scene';
import type { Cue } from '../../cues';
import { clampInt, hashText, lineCue, normalizeCast, rotate, templateScene, type TemplateActor } from './common';
import { assertShowTemplateParams } from './validate';
import type { ShowTemplateParams } from './types';

const EXPRESSIONS = ['joy', 'neutral', 'smirk', 'surprise'] as const;
const GESTURES = ['nod', 'tilt', 'glanceLeft', 'glanceRight'] as const;
const MOTIONS = ['motion.think', 'motion.palm-up', 'motion.tidy-hem', 'motion.nod-slow'] as const;
const LINE_GAP_MS = 12_000;

function dialogueBeats(params: ShowTemplateParams, actors: readonly TemplateActor[]): Beat[] {
  const seed = hashText(`${params.theme}:${params.seed ?? 1}`);
  const lineCount = clampInt(params.durationMs / LINE_GAP_MS, 3, 12);
  const slot = Math.floor((params.durationMs - 4_000) / lineCount);
  const mid = Math.floor(lineCount / 2);
  const beats: Beat[] = [];
  const push = (at: number, cue: Cue): void => {
    beats.push({ at: Math.max(0, at), cue });
  };
  const main = actors[0]!.id;

  push(0, { kind: 'camera', preset: 'wide' });
  push(0, { kind: 'expression', tag: 'neutral', actor: main });
  push(0, { kind: 'look', target: 'camera', holdMs: 2_000, actor: main });

  for (let index = 0; index < lineCount; index += 1) {
    const at = index * slot;
    const actor = actors[index % actors.length]!.id;
    const partner = actors.length > 1 ? actors[(index + 1) % actors.length]!.id : undefined;
    const tag = rotate(EXPRESSIONS, seed + index)[0]!;
    push(at, lineCue(params, index, 'ambient', Math.min(6_000, slot - 500), actor));
    push(at, { kind: 'expression', tag, holdMs: Math.min(6_000, slot - 500), actor });
    push(at + 300, {
      kind: 'gesture',
      gesture: rotate(GESTURES, seed + index)[0]!,
      intensity: 0.8,
      actor,
    });
    if (index % 3 === 1) {
      push(at + 700, { kind: 'motion', motion: rotate(MOTIONS, seed + index)[0]!, actor });
    }
    if (index === mid) {
      if (partner) {
        push(at, {
          kind: 'move',
          actor,
          to: { near: partner },
          facing: { actor: partner },
          durationMs: 1_400,
          speed: 'walk',
        });
      } else {
        push(at, {
          kind: 'move',
          actor,
          to: { slot: 'center' },
          facing: 'camera',
          durationMs: 1_200,
          speed: 'walk',
        });
      }
    }
  }

  const lastAt = (lineCount - 1) * slot;
  const lastActor = actors[(lineCount - 1) % actors.length]!.id;
  push(mid * slot + 200, { kind: 'camera', preset: 'medium', target: main, durationMs: 600 });
  push(lastAt + 200, { kind: 'camera', preset: 'close', target: lastActor, durationMs: 600 });
  push(lastAt + 500, { kind: 'look', target: 'camera', holdMs: 3_000, actor: lastActor });
  return beats;
}

export function buildDialogueTemplate(params: ShowTemplateParams): Scene {
  assertShowTemplateParams('dialogue', params);
  const actors = normalizeCast(params.cast);
  return templateScene(params, 'dialogue', actors, dialogueBeats(params, actors));
}
