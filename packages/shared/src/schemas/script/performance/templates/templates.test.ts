import { describe, expect, it } from 'vitest';
import type { Cue } from '../../cues';
import { sceneSchema, type Scene } from '../../scene';
import { compilePerformanceScore } from '../compile';
import {
  ShowTemplateParamError,
  renderShowTemplate,
  songBeatPlan,
  validateShowTemplateParams,
  type ShowTemplateParams,
} from '.';

function params(overrides: Partial<ShowTemplateParams> = {}): ShowTemplateParams {
  return {
    id: 'show.test',
    theme: '雨后的便利店',
    cast: ['xuetuan', 'rankaluli'],
    durationMs: 90_000,
    ...overrides,
  };
}

function cuesOf(scene: Scene) {
  return scene.beats.map((beat) => beat.cue);
}

describe('M4 模板参数校验', () => {
  it('拒绝空角色、单人小品、时长越界、道具超限、重复角色与非法 BPM', () => {
    expect(validateShowTemplateParams('dialogue', params({ cast: [] }))).not.toEqual([]);
    expect(validateShowTemplateParams('skit', params({ cast: ['xuetuan'] }))).not.toEqual([]);
    expect(validateShowTemplateParams('dialogue', params({ durationMs: 20_000 }))).not.toEqual([]);
    expect(validateShowTemplateParams('dialogue', params({ durationMs: 200_000 }))).not.toEqual([]);
    expect(
      validateShowTemplateParams('dialogue', params({ props: ['a', 'b', 'c', 'd', 'e'] })),
    ).not.toEqual([]);
    expect(
      validateShowTemplateParams('dialogue', params({ cast: ['xuetuan', 'actor:xuetuan'] })),
    ).not.toEqual([]);
    expect(validateShowTemplateParams('song', params({ bpm: 20 }))).not.toEqual([]);
  });

  it('非法参数渲染时抛出带 issues 的错误', () => {
    expect(() => renderShowTemplate('skit', params({ cast: ['xuetuan'] }))).toThrow(
      ShowTemplateParamError,
    );
    try {
      renderShowTemplate('song', params({ bpm: 400 }));
    } catch (error) {
      expect(error).toBeInstanceOf(ShowTemplateParamError);
      expect((error as ShowTemplateParamError).issues.length).toBeGreaterThan(0);
    }
  });

  it('合法参数返回 v2 场景与标题元数据', () => {
    const result = renderShowTemplate('dialogue', params());
    expect(result.showType).toBe('dialogue');
    expect(result.title).toContain('雨后的便利店');
    expect(result.cast).toEqual(['actor:xuetuan', 'actor:rankaluli']);
    expect(() => sceneSchema.parse(result.scene)).not.toThrow();
    expect(result.scene.schemaVersion).toBe(2);
  });
});

describe('M4 dialogue 模板', () => {
  it('台词 + 表情 + 手势 + 走位 + 镜头齐备，且时长贴近目标', () => {
    const { scene } = renderShowTemplate('dialogue', params());
    const cues = cuesOf(scene);
    const kinds = new Set(cues.map((cue) => cue.kind));
    expect(kinds.has('line')).toBe(true);
    expect(kinds.has('expression')).toBe(true);
    expect(kinds.has('gesture')).toBe(true);
    expect(kinds.has('move')).toBe(true);
    expect(kinds.has('camera')).toBe(true);
    expect(cues.filter((cue) => cue.kind === 'line').length).toBeGreaterThanOrEqual(3);
    const cast = new Set(scene.cast ?? []);
    const lines = cues.filter(
      (cue): cue is Extract<Cue, { kind: 'line' | 'speak' }> =>
        cue.kind === 'line' || cue.kind === 'speak',
    );
    expect(lines.every((cue) => Boolean(cue.actor) && cast.has(cue.actor!))).toBe(true);
    expect(new Set(lines.map((cue) => cue.actor)).size).toBe(2);

    const score = compilePerformanceScore(scene);
    expect(score.durationMs).toBeLessThanOrEqual(90_000);
    expect(score.durationMs).toBeGreaterThanOrEqual(75_000);
    expect(score.tracks.space.length).toBeGreaterThan(0);
    expect(score.tracks.camera.length).toBe(3);
  });

  it('外部台词改为 speak，且同参数渲染稳定', () => {
    const input = params({ lines: ['第一句台词', '第二句台词'] });
    const first = renderShowTemplate('dialogue', input);
    const second = renderShowTemplate('dialogue', input);
    expect(JSON.stringify(first.scene)).toBe(JSON.stringify(second.scene));
    const speaks = cuesOf(first.scene).filter((cue) => cue.kind === 'speak');
    expect(speaks.length).toBeGreaterThanOrEqual(3);
    expect(speaks.every((cue) => cue.kind === 'speak' && cue.tts)).toBe(true);
  });
});

describe('M4 song 节拍与口型', () => {
  it('songBeatPlan 输出均匀节拍与强拍下标', () => {
    const plan = songBeatPlan(120, 10_000, 4);
    expect(plan.beatMs).toBe(500);
    expect(plan.barMs).toBe(2_000);
    expect(plan.beats.map((beat) => beat.at)).toEqual([
      0, 500, 1_000, 1_500, 2_000, 2_500, 3_000, 3_500, 4_000, 4_500,
      5_000, 5_500, 6_000, 6_500, 7_000, 7_500, 8_000, 8_500, 9_000, 9_500,
    ]);
    expect(plan.strongBeats).toEqual([0, 4, 8, 12, 16]);
  });

  it('BGM、麦克风生命周期与口型强拍对齐', () => {
    const input = params({ cast: ['xuetuan'], durationMs: 72_000, bpm: 120 });
    const { scene } = renderShowTemplate('song', input);
    const plan = songBeatPlan(120, 72_000, 4);
    const cues = cuesOf(scene);

    const sound = cues.find((cue) => cue.kind === 'sound');
    expect(sound).toEqual({ kind: 'sound', sound: 'bgm:theme-warm', volume: 0.3 });
    const props = cues.filter(
      (cue): cue is Extract<Cue, { kind: 'prop' }> => cue.kind === 'prop',
    );
    expect(props.map((cue) => cue.prop)).toEqual([
      'microphone',
      'microphone',
      'microphone',
    ]);
    expect(props.map((cue) => cue.action)).toEqual(['hold', 'use', 'put-away']);
    expect(props.every((cue) => cue.actor === 'actor:xuetuan')).toBe(true);

    const mouth = scene.beats.filter(
      (beat) => beat.cue.kind === 'line' || beat.cue.kind === 'speak',
    );
    expect(mouth.length).toBeGreaterThanOrEqual(10);
    for (const item of mouth) {
      const beat = plan.beats.find((entry) => entry.at === item.at);
      expect(beat, `口型 ${item.at} 不在节拍网格上`).toBeDefined();
      expect(beat?.strong).toBe(true);
    }
    const score = compilePerformanceScore(scene);
    expect(score.tracks.audio).toHaveLength(1);
    expect(score.tracks.lines.length).toBe(mouth.length);
    expect(score.lighting).toBe('spot');
  });
});
