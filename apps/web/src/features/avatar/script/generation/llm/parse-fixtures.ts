/** 生成场景解析测试夹具（批次 16 从 parse.test.ts 外提，守 260 行预警） */
export const VALID = {
  id: 'gen.tea-hello',
  triggers: ['touch::body::tap'],
  priority: 2,
  cooldownMs: 180_000,
  interrupt: 'all',
  beats: [
    { at: 0, cue: { kind: 'look', target: 'camera' } },
    { at: 0, cue: { kind: 'expression', tag: 'joy', holdMs: 3000 } },
    { at: 0, cue: { kind: 'line', pool: 'head-tap' } },
    { at: 8000, cue: { kind: 'wait', ms: 2000 } },
    { at: 12000, cue: { kind: 'motion', motion: 'motion.stance-sway' } },
    { at: 18000, cue: { kind: 'prop', prop: 'teacup', action: 'attach' } },
    { at: 26000, cue: { kind: 'line', pool: 'ambient' } },
    { at: 42000, cue: { kind: 'wait', ms: 2500 } },
    { at: 52000, cue: { kind: 'prop', prop: 'teacup', action: 'detach' } },
    { at: 64000, cue: { kind: 'gesture', gesture: 'nod', intensity: 0.5 } },
    { at: 78000, cue: { kind: 'line', pool: 'work-rest' } },
    { at: 90000, cue: { kind: 'look', target: 'camera' } },
  ],
};

export function clone(patch: Record<string, unknown> = {}): unknown {
  return { ...VALID, ...patch, beats: VALID.beats };
}

export function withBeat(patch: Record<string, unknown>, index = 0): unknown {
  const beats = VALID.beats.map((beat, i) => (i === index ? { ...beat, ...patch } : beat));
  return { ...VALID, beats };
}
