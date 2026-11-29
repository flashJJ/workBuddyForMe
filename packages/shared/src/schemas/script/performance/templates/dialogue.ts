/**
 * v6.0 M4：对话剧模板。
 *
 * 台词等距排布，每句配表情 + 手势；中段走位、三次镜头切换。
 * 多人时主角靠近对手并对视；单人回 center 面向镜头。
 */

import type { Beat, Scene } from '../../scene';
import type { Cue } from '../../cues';
import { clampInt, hashText, lineCue, normalizeCast, rotate, templateScene } from './common';
import { assertShowTemplateParams } from './validate';
import type { ShowTemplateParams } from './types';

const EXPRESSIONS = ['joy', 'neutral', 'smirk', 'surprise'] as const;
const GESTURES = ['nod', 'tilt', 'glanceLeft', 'glanceRight'] as const;
const MOTIONS = ['motion.think', 'motion.palm-up', 'motion.tidy-hem', 'motion.nod-slow'] as const;
const LINE_GAP_MS = 12_000;

function dialogueBeats(params: ShowTemplateParams, speaker: string, partner?: string): Beat[] {
  const seed = hashText(`${params.theme}:${params.seed ?? 1}`);
  const lineCount = clampInt(params.durationMs / LINE_GAP_MS, 3, 12);
  const slot = Math.floor((params.durationMs - 4_000) / lineCount);
  const mid = Math.floor(lineCount / 2);
  const beats: Beat[] = [];
  const push = (at: number, cue: Cue): void => {
    beats.push({ at: Math.max(0, at), cue });
  };

  push(0, { kind: 'camera', preset: 'wide' });
  push(0, { kind: 'expression', tag: 'neutral' });
  push(0, { kind: 'look', target: 'camera', holdMs: 2_000 });

  for (let index = 0; index < lineCount; index += 1) {
    const at = index * slot;
    const tag = rotate(EXPRESSIONS, seed + index)[0]!;
    push(at, lineCue(params, index, 'ambient', Math.min(6_000, slot - 500)));
    push(at, { kind: 'expression', tag, holdMs: Math.min(6_000, slot - 500) });
    push(at + 300, { kind: 'gesture', gesture: rotate(GESTURES, seed + index)[0]!, intensity: 0.8 });
    if (index % 3 === 1) {
      push(at + 700, { kind: 'motion', motion: rotate(MOTIONS, seed + index)[0]! });
    }
    if (index === mid) {
      if (partner) {
        push(at, {
          kind: 'move',
          to: { near: partner },
          facing: { actor: partner },
          durationMs: 1_400,
          speed: 'walk',
        });
      } else {
        push(at, { kind: 'move', to: { slot: 'center' }, facing: 'camera', durationMs: 1_200, speed: 'walk' });
      }
    }
  }

  const lastAt = (lineCount - 1) * slot;
  push(mid * slot + 200, { kind: 'camera', preset: 'medium', target: speaker, durationMs: 600 });
  push(lastAt + 200, { kind: 'camera', preset: 'close', target: speaker, durationMs: 600 });
  push(lastAt + 500, { kind: 'look', target: 'camera', holdMs: 3_000 });
  return beats;
}

export function buildDialogueTemplate(params: ShowTemplateParams): Scene {
  assertShowTemplateParams('dialogue', params);
  const actors = normalizeCast(params.cast);
  const speaker = actors[0]?.id ?? 'actor:xuetuan';
  const partner = actors.length > 1 ? actors[1]!.id : undefined;
  return templateScene(params, 'dialogue', actors, dialogueBeats(params, speaker, partner));
}
