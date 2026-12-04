import { describe, expect, it } from 'vitest';
import type { Scene } from '../../scene';
import { summarizeGenerationQuality, type GenerationQualityInput } from './report';

function sceneWith(id: string, beats: unknown): Scene {
  return {
    id,
    schemaVersion: 2,
    showType: 'dialogue',
    triggers: [],
    priority: 2,
    cooldownMs: 0,
    interrupt: 'all',
    cast: ['actor:a'],
    beats,
  } as unknown as Scene;
}

const BASE: GenerationQualityInput = {
  outcomes: [
    { at: 1, reason: 'invalid', issues: ['未登记道具 pack.cup', '道具 pack.cup 在没有 show 的情况下 hold'] },
    { at: 2, reason: 'provider', issues: ['provider timeout'] },
    { at: 3, reason: 'ok', issues: [] },
    { at: 4, reason: 'invalid', issues: ['客串 neighbor 入场晚于最后一条 beat'] },
  ],
  scenes: [
    sceneWith('gen.coverage', [
      { at: 0, cue: { kind: 'pose', preset: 'stand', actor: 'actor:a' } },
      { at: 1000, cue: { kind: 'behavior', behavior: 'behavior.bow', actor: 'actor:a' } },
      { at: 2000, cue: { kind: 'motion', motion: 'motion.wave', actor: 'actor:a' } },
      {
        at: 3000,
        cue: {
          kind: 'sequence',
          actor: 'actor:a',
          totalMs: 4000,
          steps: [{ at: 0, motion: 'motion.clap' }],
        },
      },
      {
        at: 5000,
        cue: {
          kind: 'branch',
          if: { kind: 'mood', mood: 'calm' },
          then: [{ kind: 'pose', preset: 'sit-sill', actor: 'actor:a' }],
        },
      },
      { at: 6000, cue: { kind: 'prop', prop: 'pack.none', action: 'show', actor: 'actor:a' } },
    ]),
  ],
  primitives: {
    poses: ['stand', 'sit-sill', 'dance'],
    behaviors: ['behavior.bow', 'behavior.sleep'],
    motions: ['motion.wave', 'motion.clap', 'motion.never'],
  },
  refs: { props: {}, sceneSets: [], guests: [], models: ['vrm:builtin:feibi'] },
  top: 3,
};

describe('v6.15 M3：生成质量报告', () => {
  it('失败原因按类别聚合，保留原文样本', () => {
    const report = summarizeGenerationQuality(BASE);
    expect(report.window).toEqual({ outcomes: 4, failed: 3, succeeded: 1 });
    expect(report.staging).toEqual({
      scenes: 1,
      avgScore: 10,
      lowScore: 1,
      cameraSwitches: 0,
      actScenes: 0,
    });
    expect(report.failures).toEqual([
      { category: 'prop', count: 2, samples: ['未登记道具 pack.cup', '道具 pack.cup 在没有 show 的情况下 hold'] },
      { category: 'guest', count: 1, samples: ['客串 neighbor 入场晚于最后一条 beat'] },
      { category: 'provider', count: 1, samples: ['provider timeout'] },
    ]);
  });

  it('原语覆盖统计分支与 sequence，未上台清单稳定排序', () => {
    const { coverage } = summarizeGenerationQuality(BASE);
    expect(coverage.poses).toEqual({ total: 3, used: 2, unused: ['dance'] });
    expect(coverage.behaviors).toEqual({ total: 2, used: 1, unused: ['behavior.sleep'] });
    expect(coverage.motions).toEqual({ total: 3, used: 2, unused: ['motion.never'] });
  });

  it('降级 Top N 按引用校验原因聚合，可截断', () => {
    const report = summarizeGenerationQuality(BASE);
    expect(report.degradedTop).toEqual([
      { reason: 'prop:unknown:pack.none', count: 1, sample: 'gen.coverage' },
    ]);

    const limited = summarizeGenerationQuality({ ...BASE, top: 0 });
    expect(limited.degradedTop).toEqual([]);
  });

  it('没有失败记录时窗口为空且不产生类别', () => {
    const report = summarizeGenerationQuality({
      ...BASE,
      outcomes: [{ at: 1, reason: 'ok', issues: [] }],
      scenes: [],
    });
    expect(report.window).toEqual({ outcomes: 1, failed: 0, succeeded: 1 });
    expect(report.failures).toEqual([]);
    expect(report.degradedTop).toEqual([]);
  });
});
