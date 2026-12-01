/**
 * v6.0 M4：小品模板。
 *
 * 2–3 人对手戏：按目标时长百分比排关键节点，保证任何时长都有
 * 对视走位、道具成对出现与一次 give 递接；余下时间用台词填满。
 */

import type { Beat, Scene } from '../../scene';
import type { Cue } from '../../cues';
import { hashText, lineCue, normalizeCast, rotate, templateScene } from './common';
import { assertShowTemplateParams } from './validate';
import type { ShowTemplateParams } from './types';

const EXPRESSIONS = ['joy', 'surprise', 'smirk', 'neutral'] as const;
const GESTURES = ['nod', 'tilt', 'glanceLeft', 'glanceRight'] as const;

export function buildSkitTemplate(params: ShowTemplateParams): Scene {
  assertShowTemplateParams('skit', params);
  const actors = normalizeCast(params.cast);
  const lead = actors[0]!.id;
  const partner = actors[1]!.id;
  const extra = actors[2]?.id;
  const baseProp = params.props?.[0]?.trim() || 'table';
  const handProp = params.props?.[1]?.trim() || 'teacup';
  const seed = hashText(`${params.theme}:${params.seed ?? 1}`);
  const beats: Beat[] = [];
  let lineIndex = 0;
  const push = (at: number, cue: Cue): void => {
    beats.push({ at: Math.max(0, at), cue });
  };
  const at = (ratio: number): number =>
    Math.min(params.durationMs - 1_500, Math.round(params.durationMs * ratio));
  const line = (ratio: number, actorIndex: number): void => {
    const when = at(ratio);
    const actor = actors[actorIndex % actors.length]!.id;
    push(when, lineCue(params, lineIndex, 'ambient', 4_800, actor));
    push(when, {
      kind: 'expression',
      tag: rotate(EXPRESSIONS, seed + lineIndex + actorIndex)[0]!,
      holdMs: 4_000,
      actor,
    });
    push(when + 400, {
      kind: 'gesture',
      gesture: rotate(GESTURES, seed + lineIndex)[0]!,
      intensity: 0.8,
      actor,
    });
    push(when + 500, { kind: 'look', target: 'camera', holdMs: 2_000, actor });
    lineIndex += 1;
  };

  push(0, { kind: 'camera', preset: 'wide' });
  push(0, { kind: 'expression', tag: 'neutral', actor: lead });
  line(0, 0);

  push(at(0.02), {
    kind: 'move',
    actor: lead,
    to: { near: partner },
    facing: { actor: partner },
    durationMs: 1_400,
  });
  push(at(0.06), { kind: 'prop', prop: baseProp, action: 'show' });
  push(at(0.08), {
    kind: 'prop',
    prop: handProp,
    action: 'hold',
    pair: { base: baseProp, on: handProp },
    actor: lead,
  });
  push(at(0.12), { kind: 'prop', prop: handProp, action: 'use', actor: lead });
  // v6.2 M3：用过先放回桌面（落点由 manifest 承托件决定），再由对手拿走
  push(at(0.3), {
    kind: 'prop',
    prop: handProp,
    action: 'place',
    actor: lead,
    pair: { base: baseProp, on: handProp },
  });
  line(0.18, 1);
  push(at(0.24), {
    kind: 'move',
    actor: partner,
    to: { near: lead },
    facing: { actor: lead },
    durationMs: 1_400,
  });
  line(0.32, 0);
  push(at(0.38), { kind: 'prop', prop: handProp, action: 'give', target: partner, actor: lead });
  line(0.42, 1);
  if (extra) {
    line(0.46, 2);
    push(at(0.46), {
      kind: 'move',
      actor: extra,
      to: { near: partner },
      facing: { actor: partner },
      durationMs: 1_000,
    });
  }
  push(at(0.5), { kind: 'camera', preset: 'medium', target: lead, durationMs: 600 });
  push(at(0.56), {
    kind: 'move',
    actor: lead,
    to: { slot: 'center' },
    facing: 'camera',
    durationMs: 1_200,
  });
  line(0.62, 0);
  if (extra) line(0.68, 2);
  push(at(0.7), { kind: 'camera', preset: 'close', target: partner, durationMs: 600 });
  line(0.76, 1);
  push(at(0.84), {
    kind: 'move',
    actor: partner,
    to: { near: lead },
    facing: { actor: lead },
    durationMs: 1_400,
  });
  line(0.9, 0);
  line(0.94, 1);
  push(at(0.94), { kind: 'prop', prop: baseProp, action: 'hide', actor: lead });
  return templateScene(params, 'skit', actors, beats);
}
