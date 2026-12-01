import { describe, expect, it } from 'vitest';
import type { Cue } from '../../cues';
import type { Scene } from '../../scene';
import { compilePerformanceScore } from '../compile';
import { renderShowTemplate, type ShowTemplateParams } from '.';

function params(overrides: Partial<ShowTemplateParams> = {}): ShowTemplateParams {
  return {
    id: 'show.test',
    theme: '月光练习曲',
    cast: ['xuetuan'],
    durationMs: 96_000,
    ...overrides,
  };
}

function cuesOf(scene: Scene): Cue[] {
  return scene.beats.map((beat) => beat.cue);
}

function movesOf(scene: Scene): Extract<Cue, { kind: 'move' }>[] {
  return cuesOf(scene).filter((cue): cue is Extract<Cue, { kind: 'move' }> => cue.kind === 'move');
}

describe('M4 dance 模板', () => {
  it('动作序列 ≥8 个不重复动作，含走位与 cool 灯光', () => {
    const { scene } = renderShowTemplate('dance', params());
    expect(scene.showType).toBe('dance');
    expect(scene.stage?.lighting).toBe('cool');

    const sequences = cuesOf(scene).filter(
      (cue): cue is Extract<Cue, { kind: 'sequence' }> => cue.kind === 'sequence',
    );
    expect(sequences.length).toBeGreaterThanOrEqual(1);
    expect(sequences.every((cue) => cue.steps.length === 8)).toBe(true);
    expect(sequences.every((cue) => cue.actor === 'actor:xuetuan')).toBe(true);

    const score = compilePerformanceScore(scene);
    const motions = score.tracks.body
      .map((step) => step.cue)
      .filter((cue): cue is Extract<Cue, { kind: 'motion' }> => cue.kind === 'motion');
    expect(new Set(motions.map((cue) => cue.motion)).size).toBeGreaterThanOrEqual(8);
    // sequence 展开后的每个动作都继承执行角色
    expect(motions.every((cue) => cue.actor === 'actor:xuetuan')).toBe(true);
    expect(score.tracks.space.length).toBeGreaterThanOrEqual(2);
    expect(score.tracks.camera.length).toBeGreaterThanOrEqual(2);
    expect(score.lighting).toBe('cool');
  });

  it('短时长仍能产出完整 8 步序列', () => {
    const { scene } = renderShowTemplate('dance', params({ durationMs: 30_000 }));
    const score = compilePerformanceScore(scene);
    const motions = score.tracks.body
      .map((step) => step.cue)
      .filter((cue): cue is Extract<Cue, { kind: 'motion' }> => cue.kind === 'motion')
      .map((cue) => cue.motion);
    expect(new Set(motions).size).toBe(8);
  });
});

describe('M4 skit 模板', () => {
  function skit(overrides: Partial<ShowTemplateParams> = {}) {
    return renderShowTemplate(
      'skit',
      params({
        theme: '打烊前的最后一杯茶',
        cast: ['xuetuan', 'rankaluli', 'feibi'],
        durationMs: 90_000,
        ...overrides,
      }),
    );
  }

  it('2–3 人对手戏：pair、give 与对视目标都在 cast 内', () => {
    const { scene } = skit();
    expect(scene.cast).toEqual(['actor:xuetuan', 'actor:rankaluli', 'actor:feibi']);
    const cast = new Set(scene.cast ?? []);
    const cues = cuesOf(scene);
    const propCues = cues.filter(
      (cue): cue is Extract<Cue, { kind: 'prop' }> => cue.kind === 'prop',
    );
    expect(propCues.map((cue) => cue.action)).toEqual(['show', 'hold', 'use', 'place', 'give', 'hide']);
    const pairCues = propCues.filter((cue) => cue.pair);
    // v6.2 M3：hold 与 place 都声明了同一对承托/手持件
    expect(pairCues).toHaveLength(2);
    expect(pairCues.every((cue) => cue.pair?.base === 'table' && cue.pair?.on === 'teacup')).toBe(true);

    const give = propCues.find((cue) => cue.action === 'give');
    expect(give?.target).toBeDefined();
    expect(cast.has(give!.target!)).toBe(true);
    expect(give?.actor).toBe('actor:xuetuan');
    expect(propCues.every((cue) => !cue.actor || cast.has(cue.actor))).toBe(true);
    const lineActors = new Set(
      cues
        .filter(
          (cue): cue is Extract<Cue, { kind: 'line' | 'speak' }> =>
            cue.kind === 'line' || cue.kind === 'speak',
        )
        .map((cue) => cue.actor),
    );
    expect(lineActors.size).toBe(3);
    const facingTargets = movesOf(scene)
      .map((cue) => cue.facing)
      .filter((facing): facing is { actor: string } => typeof facing === 'object' && 'actor' in facing)
      .map((facing) => facing.actor);
    expect(facingTargets.length).toBeGreaterThan(0);
    expect(facingTargets.every((actor) => cast.has(actor))).toBe(true);

    const props = new Set(propCues.flatMap((cue) => [cue.prop, ...(cue.pair ? [cue.pair.base, cue.pair.on] : [])]));
    expect(props.size).toBeLessThanOrEqual(4);
    expect(compilePerformanceScore(scene).tracks.props).toHaveLength(propCues.length);
  });

  it('两人配置同样成立，且台词填充到收尾', () => {
    const { scene } = skit({ cast: ['xuetuan', 'rankaluli'] });
    const lines = cuesOf(scene).filter((cue) => cue.kind === 'line');
    expect(lines.length).toBeGreaterThanOrEqual(6);
    expect(scene.beats.at(-1)!.at).toBeLessThan(90_000);
    expect(scene.beats.every((beat, index) => index === 0 || beat.at >= scene.beats[index - 1]!.at)).toBe(true);
  });
});

describe('M4 模板参数化', () => {
  it('角色、时长、道具与主题都会改变产物', () => {
    const base = renderShowTemplate('song', {
      id: 'show.song',
      theme: '夏夜的电台',
      cast: ['xuetuan'],
      durationMs: 72_000,
      bpm: 120,
    });
    const changed = renderShowTemplate('song', {
      id: 'show.song',
      theme: '冬夜的电台',
      cast: ['feibi'],
      durationMs: 60_000,
      bpm: 96,
      props: ['guitar'],
    });
    expect(JSON.stringify(base.scene)).not.toBe(JSON.stringify(changed.scene));
    const changedProps = cuesOf(changed.scene)
      .filter((cue): cue is Extract<Cue, { kind: 'prop' }> => cue.kind === 'prop')
      .map((cue) => cue.prop);
    expect(changedProps).toEqual(['guitar', 'guitar', 'guitar']);

    const themeA = renderShowTemplate('dialogue', params({ theme: '主题甲' }));
    const themeB = renderShowTemplate('dialogue', params({ theme: '主题乙' }));
    expect(JSON.stringify(themeA.scene)).not.toBe(JSON.stringify(themeB.scene));
  });
});
