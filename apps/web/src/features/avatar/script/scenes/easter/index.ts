/**
 * v7.29：低频 BOOTH CC0 候选动作的彩蛋场戏。
 *
 * 7 条动作只允许 preview/story，不进入默认待机池；这里把它们挂到既有触摸触发键，
 * 通过 ScriptDirector 的同键轮换被偶发播放，不新增触发键类型、不改表现写入口。
 */
import type { Scene } from '@wbfm/shared/schemas';

type EasterTrigger = 'touch::body::double' | 'touch::head::longpress' | 'touch::body::longpress';
type EasterExpressionTag = 'joy' | 'smirk' | 'surprise' | 'fear';

function easterScene(options: {
  id: string;
  trigger: EasterTrigger;
  motion: string;
  durationMs: number;
  expression?: { tag: EasterExpressionTag; holdMs: number };
  cooldownMs?: number;
  minLevel?: 'acquaintance';
}): Scene {
  const { id, trigger, motion, durationMs, expression, cooldownMs = 60_000, minLevel } = options;
  const expressionBeats: Scene['beats'] = expression
    ? [{ at: 0, cue: { kind: 'expression', tag: expression.tag, holdMs: expression.holdMs } }]
    : [];
  const beats: Scene['beats'] = [
    { at: 0, cue: { kind: 'look', target: 'camera' } },
    { at: 0, cue: { kind: 'motion', motion } },
    ...expressionBeats,
    { at: durationMs, cue: { kind: 'look', target: 'camera' } },
  ];
  return {
    id,
    triggers: [trigger],
    priority: 2,
    cooldownMs,
    interrupt: 'all',
    ...(minLevel ? { gating: { level: { min: minLevel } } } : {}),
    beats,
  };
}

export const EASTER_EGG_SCENES: readonly Scene[] = [
  easterScene({
    id: 'easter.booth-spin',
    trigger: 'touch::body::double',
    motion: 'vrma:booth-r3-spin',
    durationMs: 10950,
    expression: { tag: 'joy', holdMs: 3000 },
  }),
  easterScene({
    id: 'easter.booth-jump-clap',
    trigger: 'touch::body::double',
    motion: 'vrma:booth-r3-jump-clap',
    durationMs: 10950,
    expression: { tag: 'joy', holdMs: 3000 },
  }),
  easterScene({
    id: 'easter.booth-airplane01',
    trigger: 'touch::body::double',
    motion: 'vrma:booth-r3-airplane01',
    durationMs: 10375,
    expression: { tag: 'joy', holdMs: 2500 },
  }),
  easterScene({
    id: 'easter.booth-shy-scratch',
    trigger: 'touch::head::longpress',
    motion: 'vrma:booth-r3-shy-scratch',
    durationMs: 10950,
    expression: { tag: 'smirk', holdMs: 3000 },
    minLevel: 'acquaintance',
  }),
  easterScene({
    id: 'easter.booth-wave-both',
    trigger: 'touch::head::longpress',
    motion: 'vrma:booth-r3-wave-both',
    durationMs: 10950,
    expression: { tag: 'joy', holdMs: 3000 },
    minLevel: 'acquaintance',
  }),
  easterScene({
    id: 'easter.booth-look-around',
    trigger: 'touch::body::longpress',
    motion: 'vrma:booth-r3-look-around',
    durationMs: 16950,
    expression: { tag: 'surprise', holdMs: 2500 },
  }),
  easterScene({
    id: 'easter.booth-airplane02',
    trigger: 'touch::body::longpress',
    motion: 'vrma:booth-r3-airplane02',
    durationMs: 7458,
    expression: { tag: 'joy', holdMs: 2000 },
  }),
  easterScene({
    id: 'easter.self-tremble',
    trigger: 'touch::body::longpress',
    motion: 'vrma:self.emotion.tremble',
    durationMs: 2400,
    expression: { tag: 'fear', holdMs: 2400 },
  }),
  easterScene({
    id: 'easter.self-ok',
    trigger: 'touch::body::double',
    motion: 'vrma:self.gesture.ok',
    durationMs: 2000,
    expression: { tag: 'joy', holdMs: 2000 },
  }),
  easterScene({
    id: 'easter.self-count-fingers',
    trigger: 'touch::body::longpress',
    motion: 'vrma:self.gesture.count-fingers',
    durationMs: 3000,
    expression: { tag: 'joy', holdMs: 2000 },
  }),
];
