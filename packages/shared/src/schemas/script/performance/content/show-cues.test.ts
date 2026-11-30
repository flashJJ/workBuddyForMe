import { describe, expect, it } from 'vitest';
import { sceneSchema, type Scene } from '../../scene';
import { compilePerformanceScore } from '../compile';
import {
  allowedCueKinds,
  disallowedCueKinds,
  isCueAllowedForShowType,
  SHOW_TYPE_CUES,
} from './show-cues';

function sceneOf(input: unknown): Scene {
  return sceneSchema.parse(input);
}

describe('v6.1 L5：ShowType 的 cue 子集', () => {
  it('每种演出类型只开放约定的 cue', () => {
    expect(isCueAllowedForShowType('sound', 'song')).toBe(true);
    expect(isCueAllowedForShowType('prop', 'song')).toBe(true);
    expect(isCueAllowedForShowType('sound', 'dialogue')).toBe(false);
    expect(isCueAllowedForShowType('prop', 'dialogue')).toBe(false);
    expect(isCueAllowedForShowType('sequence', 'dance')).toBe(true);
    expect(isCueAllowedForShowType('effect', 'dance')).toBe(true);
    expect(isCueAllowedForShowType('prop', 'dance')).toBe(false);
    // 小品最全
    for (const kind of allowedCueKinds('skit')) {
      expect(SHOW_TYPE_CUES.skit).toContain(kind);
    }
    expect(isCueAllowedForShowType('emit', 'skit')).toBe(true);
  });

  it('disallowedCueKinds 去重并保持出现顺序', () => {
    const cues = [
      { kind: 'sound' as const, sound: 'bgm:theme-warm' },
      { kind: 'prop' as const, prop: 'teacup', action: 'attach' as const },
      { kind: 'sound' as const, sound: 'bgm:theme-calm' },
    ];
    expect(disallowedCueKinds(cues, 'dialogue')).toEqual(['sound', 'prop']);
  });

  it('声明 ShowType 的剧本：越界 cue 记 ignored，不进入轨道', () => {
    const score = compilePerformanceScore(
      sceneOf({
        id: 'test.subset.dialogue',
        schemaVersion: 2,
        showType: 'dialogue',
        beats: [
          { at: 0, cue: { kind: 'prop', prop: 'teacup', action: 'attach' } },
          { at: 100, cue: { kind: 'sound', sound: 'bgm:theme-warm' } },
          { at: 200, cue: { kind: 'line', pool: 'ambient' } },
        ],
      }),
    );

    expect(score.tracks.props).toHaveLength(0);
    expect(score.tracks.audio).toHaveLength(0);
    expect(score.tracks.lines).toHaveLength(1);
    expect(score.ignored.map((item) => item.kind)).toEqual(['prop', 'sound']);
    expect(score.ignored[0]?.reason).toContain('dialogue');
  });

  it('旧剧本没有 showType 时保持全能力（零回归）', () => {
    const score = compilePerformanceScore(
      sceneOf({
        id: 'test.subset.legacy',
        beats: [
          { at: 0, cue: { kind: 'prop', prop: 'teacup', action: 'attach' } },
          { at: 1000, cue: { kind: 'sound', sound: 'bgm:theme-warm' } },
        ],
      }),
    );
    expect(score.tracks.props).toHaveLength(1);
    expect(score.tracks.audio).toHaveLength(1);
    expect(score.ignored).toHaveLength(0);
  });
});
