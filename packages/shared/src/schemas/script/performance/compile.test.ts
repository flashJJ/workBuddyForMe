import { describe, expect, it } from 'vitest';
import type { ConditionContext } from '../conditions';
import { sceneSchema, type Scene } from '../scene';
import { compilePerformanceScore } from './compile';

const CONDITION: ConditionContext = {
  hour: 12,
  relationshipLevel: 'stranger',
  mood: 'normal',
  sleeping: false,
  faceAway: false,
  busy: false,
  linesEnabled: true,
  emotionEnabled: true,
};

function sceneOf(input: unknown): Scene {
  return sceneSchema.parse(input);
}

describe('compilePerformanceScore（beats → tracks）', () => {
  it('cue 按轨道归位，保持时间顺序，总时长取最晚结束', () => {
    const score = compilePerformanceScore(
      sceneOf({
        id: 'test.score',
        schemaVersion: 2,
        showType: 'skit',
        beats: [
          { at: 0, cue: { kind: 'pose', preset: 'pose.wave' } },
          { at: 100, cue: { kind: 'expression', tag: 'joy' } },
          { at: 200, cue: { kind: 'line', pool: 'ambient' } },
          { at: 300, cue: { kind: 'prop', prop: 'teacup', action: 'attach' } },
          { at: 400, cue: { kind: 'sound', sound: 'chime' } },
          { at: 500, cue: { kind: 'camera', preset: 'wide', durationMs: 600 } },
          { at: 700, cue: { kind: 'move', to: { slot: 'center' }, durationMs: 800 } },
          { at: 900, cue: { kind: 'look', target: 'camera' } },
          { at: 1000, cue: { kind: 'speak', text: '你好' } },
        ],
      }),
    );

    expect(score.sceneId).toBe('test.score');
    expect(score.schemaVersion).toBe(2);
    expect(score.showType).toBe('skit');
    // M2：灯光随 ShowType 派生（skit → warm）
    expect(score.lighting).toBe('warm');
    expect(score.durationMs).toBe(1500);
    expect(score.tracks.body.map((step) => step.at)).toEqual([0]);
    expect(score.tracks.face.map((step) => step.at)).toEqual([100, 900]);
    expect(score.tracks.lines.map((step) => step.at)).toEqual([200, 1000]);
    expect(score.tracks.props.map((step) => step.at)).toEqual([300]);
    expect(score.tracks.audio.map((step) => step.at)).toEqual([400]);
    expect(score.tracks.camera.map((step) => step.at)).toEqual([500]);
    expect(score.tracks.space.map((step) => step.at)).toEqual([700]);
  });

  it('v6.16 M0：导演轨道并入 camera/audio/body 轨道并计入时长', () => {
    const score = compilePerformanceScore(
      sceneOf({
        id: 'test.director',
        schemaVersion: 2,
        showType: 'skit',
        cast: ['actor:xuetuan'],
        beats: [
          { at: 0, cue: { kind: 'line', pool: 'ambient' } },
          { at: 30_000, cue: { kind: 'line', pool: 'ambient' } },
        ],
        director: {
          tempo: 'normal',
          camera: [
            { at: 0, preset: 'wide' },
            { at: 5000, preset: 'close', target: 'actor:xuetuan' },
          ],
          scale: [{ at: 12_000, actor: 'actor:xuetuan', to: 1.2, durationMs: 800 }],
          audio: [{ at: 2000, sound: 'bgm:theme-calm', volume: 0.2 }],
        },
      }),
    );

    expect(score.tracks.camera.map((step) => step.at)).toEqual([0, 5000]);
    expect(score.tracks.audio.map((step) => step.at)).toEqual([2000]);
    expect(score.tracks.body.map((step) => step.at)).toEqual([12_000]);
    expect(score.durationMs).toBe(30_000);
  });

  it('sequence 按步骤展开到 body 轨道，duration 计入 totalMs', () => {
    const score = compilePerformanceScore(
      sceneOf({
        id: 'test.sequence',
        schemaVersion: 2,
        beats: [
          {
            at: 2000,
            cue: {
              kind: 'sequence',
              steps: [
                { at: 0, motion: 'motion.bow' },
                { at: 1200, wait: 400 },
                { at: 1600, pose: 'pose.chin-rest' },
              ],
              totalMs: 3600,
            },
          },
        ],
      }),
    );
    expect(score.tracks.body.map((step) => step.at)).toEqual([2000, 3600]);
    expect(score.tracks.body[0]?.cue).toMatchObject({ kind: 'motion', motion: 'motion.bow' });
    expect(score.tracks.body[1]?.cue).toMatchObject({ kind: 'pose', preset: 'pose.chin-rest' });
    expect(score.durationMs).toBe(5600);
  });

  it('branch 按条件展开；缺少上下文时记录 ignored', () => {
    const scene = sceneOf({
      id: 'test.branch',
      beats: [
        {
          at: 0,
          cue: {
            kind: 'branch',
            if: { flag: 'busy' },
            then: [
              { kind: 'wait', ms: 500 },
              { kind: 'pose', preset: 'pose.wave' },
            ],
            else: [{ kind: 'expression', tag: 'joy' }],
          },
        },
      ],
    });

    const busy = compilePerformanceScore(scene, { condition: { ...CONDITION, busy: true } });
    expect(busy.tracks.body.map((step) => step.at)).toEqual([500]);
    expect(busy.durationMs).toBe(500);

    const idle = compilePerformanceScore(scene, { condition: CONDITION });
    expect(idle.tracks.face.map((step) => step.at)).toEqual([0]);

    const noContext = compilePerformanceScore(scene);
    expect(noContext.tracks.body).toHaveLength(0);
    expect(noContext.tracks.face).toHaveLength(0);
    expect(noContext.ignored[0]?.kind).toBe('branch');
  });

  it('顶层 wait 只计入时长，不移动后续 beat', () => {
    const score = compilePerformanceScore(
      sceneOf({
        id: 'test.wait',
        beats: [
          { at: 0, cue: { kind: 'wait', ms: 1000 } },
          { at: 100, cue: { kind: 'pose', preset: 'pose.wave' } },
        ],
      }),
    );
    expect(score.tracks.body.map((step) => step.at)).toEqual([100]);
    expect(score.durationMs).toBe(1000);
  });

  it('后端降级：2D 忽略 move，无形象全部忽略，Live2D 降级 sequence', () => {
    const scene = sceneOf({
      id: 'test.degrade',
      schemaVersion: 2,
      beats: [
        { at: 0, cue: { kind: 'move', to: { slot: 'center' } } },
        { at: 100, cue: { kind: 'pose', preset: 'pose.wave' } },
        {
          at: 200,
          cue: {
            kind: 'sequence',
            steps: [{ at: 0, motion: 'motion.bow' }, { at: 100, gesture: 'nod' }],
            totalMs: 1000,
          },
        },
      ],
    });

    const stage2d = compilePerformanceScore(scene, { backend: 'stage2d' });
    expect(stage2d.tracks.space).toHaveLength(0);
    expect(stage2d.tracks.body.map((step) => step.at)).toEqual([100, 200, 300]);
    expect(stage2d.ignored.some((item) => item.kind === 'move')).toBe(true);

    const live2d = compilePerformanceScore(scene, { backend: 'live2d' });
    expect(live2d.tracks.body).toHaveLength(2);
    expect(live2d.tracks.body[1]?.cue).toMatchObject({ kind: 'gesture', gesture: 'nod' });
    expect(live2d.ignored.some((item) => item.reason?.includes('降级'))).toBe(true);

    const none = compilePerformanceScore(scene, { backend: 'none' });
    expect(none.tracks.body).toHaveLength(0);
    expect(none.tracks.space).toHaveLength(0);
    expect(none.ignored.length).toBeGreaterThanOrEqual(3);
  });
});
