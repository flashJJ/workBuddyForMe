/**
 * v6.0 M4：唱歌模板。
 *
 * BGM 走 sound cue（进演出谱 audio 轨）；口型按小节强拍排布，
 * 手势每两小节一次；麦克风按 hold → use → put-away 走完生命周期。
 */

import type { Beat, Scene } from '../../scene';
import type { Cue } from '../../cues';
import { hashText, lineCue, normalizeCast, rotate, templateScene } from './common';
import { assertShowTemplateParams } from './validate';
import { songBeatPlan } from './song-plan';
import { SHOW_TEMPLATE_DEFAULT_BPM, type ShowTemplateParams } from './types';

const GESTURES = ['nod', 'tilt', 'glanceLeft', 'glanceRight'] as const;
const MOTIONS = ['motion.wave-left', 'motion.clap', 'motion.shy', 'motion.palm-up'] as const;

export function buildSongTemplate(params: ShowTemplateParams): Scene {
  assertShowTemplateParams('song', params);
  const actors = normalizeCast(params.cast);
  const speaker = actors[0]?.id ?? 'actor:xuetuan';
  const partner = actors.length > 1 ? actors[1]!.id : undefined;
  const plan = songBeatPlan(params.bpm ?? SHOW_TEMPLATE_DEFAULT_BPM, params.durationMs, 4);
  const seed = hashText(`${params.theme}:${params.seed ?? 1}`);
  const mic = params.props?.[0]?.trim() || 'microphone';
  const bars = plan.beats.filter((beat) => beat.strong);
  const beats: Beat[] = [];
  const push = (at: number, cue: Cue): void => {
    beats.push({ at: Math.max(0, Math.round(at)), cue });
  };

  push(0, { kind: 'sound', sound: 'bgm:theme-warm', volume: 0.3 });
  push(0, { kind: 'expression', tag: 'joy', holdMs: 3_000, actor: speaker });
  push(0, { kind: 'prop', prop: mic, action: 'hold', actor: speaker });
  push(0, { kind: 'camera', preset: 'wide' });

  // 第 1 小节起进人声；每个小节首拍一条口型，保证与节拍网格严格对齐
  for (let index = 1; index < bars.length; index += 1) {
    const at = bars[index]!.at;
    push(at, lineCue(params, index - 1, 'cheer', plan.barMs - 200, speaker));
    push(at, {
      kind: 'gesture',
      gesture: rotate(GESTURES, seed + index)[0]!,
      intensity: 0.85,
      actor: speaker,
    });
    if (index % 2 === 0) {
      push(at + plan.beatMs / 2, {
        kind: 'motion',
        motion: rotate(MOTIONS, seed + index)[0]!,
        actor: speaker,
      });
    }
    if (index === 1) push(at, { kind: 'prop', prop: mic, action: 'use', actor: speaker });
  }

  const midBar = bars[Math.floor(bars.length / 2)];
  const endBar = bars[Math.max(1, bars.length - 2)];
  if (midBar) {
    push(midBar.at + plan.beatMs / 2, {
      kind: 'camera',
      preset: 'close',
      target: speaker,
      durationMs: 600,
    });
  }
  if (endBar) {
    push(endBar.at, { kind: 'camera', preset: 'medium', target: speaker, durationMs: 600 });
    if (partner) {
      push(endBar.at, {
        kind: 'move',
        actor: speaker,
        to: { near: partner },
        facing: { actor: partner },
        durationMs: 1_200,
        speed: 'walk',
      });
    }
  }
  push(params.durationMs - plan.beatMs * 2, {
    kind: 'prop',
    prop: mic,
    action: 'put-away',
    actor: speaker,
  });
  return templateScene(params, 'song', actors, beats);
}
