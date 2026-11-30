import { describe, expect, it } from 'vitest';
import type { Scene } from '../../scene';
import { evaluateShowQuality } from './quality';

function danceScene(id: string, theme?: string): { scene: Scene; theme?: string } {
  const motions = [
    'motion.wave-left',
    'motion.clap',
    'motion.stomp',
    'motion.side-stretch',
    'motion.head-tilt-curious',
    'motion.nod-slow',
    'motion.palm-up',
    'motion.salute',
  ];
  const scene: Scene = {
    id,
    schemaVersion: 2,
    showType: 'dance',
    triggers: [],
    priority: 2,
    cooldownMs: 0,
    interrupt: 'all',
    cast: ['actor:a'],
    beats: [
      {
        at: 0,
        cue: {
          kind: 'sequence',
          actor: 'actor:a',
          totalMs: 60_000,
          steps: motions.map((motion, index) => ({ at: index * 1000, motion })),
        },
      },
    ],
  } as unknown as Scene;
  return { scene, theme };
}

function dialogueScene(id: string, theme?: string): { scene: Scene; theme?: string } {
  const scene: Scene = {
    id,
    schemaVersion: 2,
    showType: 'dialogue',
    triggers: [],
    priority: 2,
    cooldownMs: 0,
    interrupt: 'all',
    cast: ['actor:a'],
    beats: [
      { at: 0, cue: { kind: 'motion', motion: 'motion.think', actor: 'actor:a' } },
      { at: 20_000, cue: { kind: 'motion', motion: 'motion.tilt', actor: 'actor:a' } },
      { at: 40_000, cue: { kind: 'motion', motion: 'motion.nod', actor: 'actor:a' } },
      { at: 59_000, cue: { kind: 'line', pool: 'ambient', actor: 'actor:a', ms: 1000 } },
    ],
  };
  return { scene, theme };
}

describe('v6.0 M5：生成剧本质量评测', () => {
  it('合法率、动作多样性、时长与去重全部达标', () => {
    const report = evaluateShowQuality([danceScene('gen.dance', '夏夜'), dialogueScene('gen.dlg', '雨天')]);
    expect(report).toMatchObject({
      total: 2,
      valid: 2,
      validRate: 1,
      distinctMotions: 11,
      duplicateThemes: 0,
    });
    expect(report.meets).toMatchObject({
      validity: true,
      diversity: true,
      duration: true,
      propPairs: true,
      dedupe: true,
    });
    expect(report.minDurationMs).toBeGreaterThanOrEqual(60_000);
  });

  it('非法场景、过短时长与重复主题都会让对应指标失败', () => {
    const short: Scene = {
      id: 'gen.short',
      schemaVersion: 2,
      showType: 'dialogue',
      triggers: [],
      priority: 2,
      cooldownMs: 0,
      interrupt: 'all',
      cast: ['actor:a'],
      beats: [{ at: 0, cue: { kind: 'motion', motion: 'motion.nod', actor: 'actor:a' } }],
    };
    const invalid = { id: '', beats: [] } as unknown as Scene;
    const report = evaluateShowQuality([
      danceScene('gen.dance', '夏夜'),
      danceScene('gen.dance-2', '夏夜'),
      { scene: short },
      { scene: invalid },
    ]);
    expect(report.validRate).toBeLessThan(1);
    expect(report.meets.validity).toBe(false);
    expect(report.meets.duration).toBe(false);
    expect(report.meets.dedupe).toBe(false);
    expect(report.duplicateThemes).toBe(1);
    expect(report.issues.length).toBeGreaterThan(0);
  });
});
