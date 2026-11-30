/**
 * v6.0 M4：舞蹈模板。
 *
 * 按目标时长切 1–4 段动作序列，每段 8 步、8 条动作各出现一次；
 * 段首走位 + 镜头切换，灯光固定 cool。整场不重复动作数可达 8。
 */

import type { Beat, Scene } from '../../scene';
import type { Cue, SequenceStep } from '../../cues';
import { hashText, normalizeCast, rotate, templateScene } from './common';
import { assertShowTemplateParams } from './validate';
import type { ShowTemplateParams } from './types';

const MOTIONS = [
  'motion.wave-left',
  'motion.clap',
  'motion.stomp',
  'motion.side-stretch',
  'motion.head-tilt-curious',
  'motion.nod-slow',
  'motion.palm-up',
  'motion.salute',
] as const;
const SLOTS = ['center', 'left', 'right', 'center'] as const;
const CAMERAS = ['medium', 'follow', 'wide', 'medium'] as const;
const EXPRESSIONS = ['joy', 'smirk', 'neutral'] as const;
const STEP_GAP_MS = 1_600;
const CHUNK_MS = MOTIONS.length * STEP_GAP_MS;

function chunkSteps(offset: number): SequenceStep[] {
  return rotate(MOTIONS, offset).map((motion, index) => ({
    at: index * STEP_GAP_MS,
    motion,
    fadeMs: 160,
  }));
}

export function buildDanceTemplate(params: ShowTemplateParams): Scene {
  assertShowTemplateParams('dance', params);
  const actors = normalizeCast(params.cast);
  const speaker = actors[0]?.id ?? 'actor:xuetuan';
  const seed = hashText(`${params.theme}:${params.seed ?? 1}`);
  const chunks = Math.min(4, Math.max(1, Math.floor((params.durationMs - 8_000) / 16_000)));
  const span = (params.durationMs - 8_000) / chunks;
  const beats: Beat[] = [];
  const push = (at: number, cue: Cue): void => {
    beats.push({ at: Math.max(0, Math.round(at)), cue });
  };

  push(0, { kind: 'camera', preset: 'wide' });
  push(0, { kind: 'expression', tag: 'joy', holdMs: 2_500, actor: speaker });
  push(0, {
    kind: 'move',
    actor: speaker,
    to: { slot: SLOTS[0]! },
    facing: 'camera',
    durationMs: 1_200,
  });

  for (let chunk = 0; chunk < chunks; chunk += 1) {
    const start = 2_000 + chunk * span;
    push(start, {
      kind: 'sequence',
      steps: chunkSteps(seed + chunk * 3),
      totalMs: CHUNK_MS,
      interrupt: 'all',
      actor: speaker,
    });
    push(start, {
      kind: 'expression',
      tag: rotate(EXPRESSIONS, seed + chunk)[0]!,
      holdMs: 4_000,
      actor: speaker,
    });
    push(start, {
      kind: 'move',
      actor: speaker,
      to: { slot: SLOTS[chunk % SLOTS.length]! },
      facing: 'camera',
      durationMs: 1_000,
      speed: 'shuffle',
    });
    if (chunk > 0) {
      push(start, {
        kind: 'camera',
        preset: rotate(CAMERAS, seed + chunk)[0]!,
        target: speaker,
        durationMs: 600,
      });
    }
  }

  const lastStart = 2_000 + (chunks - 1) * span;
  push(lastStart + CHUNK_MS, {
    kind: 'look',
    target: 'camera',
    holdMs: 3_000,
    actor: speaker,
  });
  return templateScene(params, 'dance', actors, beats, 'cool');
}
