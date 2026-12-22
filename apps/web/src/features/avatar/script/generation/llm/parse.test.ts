import { describe, expect, it } from 'vitest';
import { parseGeneratedScene } from './parse';
import { VALID, clone, withBeat } from './parse-fixtures';
describe('生成场景解析（P8.3）', () => {
  it('合法 JSON 保留，代码围栏也能解析', () => {
    const parsed = parseGeneratedScene('```json\n' + JSON.stringify(VALID) + '\n```');
    expect(parsed.issues).toEqual([]);
    expect(parsed.scene?.id).toBe('gen.tea-hello');
  });

  it('非 JSON / 未知原语 / 未知触发键一律拒绝', () => {
    expect(parseGeneratedScene('不是 JSON').scene).toBeNull();
    expect(parseGeneratedScene(JSON.stringify(clone({ triggers: ['touch::missing::tap'] }))).scene).toBeNull();
    expect(
      parseGeneratedScene(JSON.stringify(withBeat({ cue: { kind: 'behavior', behavior: 'x' } }))).scene,
    ).toBeNull();
  });

  it('拒绝带状态的 pose / behavior / VRMA / 未接线 cue', () => {
    expect(
      parseGeneratedScene(JSON.stringify(withBeat({ cue: { kind: 'pose', preset: 'sleep' } }))).scene,
    ).toBeNull();
    expect(
      parseGeneratedScene(
        JSON.stringify(withBeat({ cue: { kind: 'behavior', behavior: 'behavior.lifted' } })),
      ).scene,
    ).toBeNull();
    expect(
      parseGeneratedScene(
        JSON.stringify(withBeat({ cue: { kind: 'motion', motion: 'motion:wave.vrma' } })),
      ).scene,
    ).toBeNull();
    expect(
      parseGeneratedScene(JSON.stringify(withBeat({ cue: { kind: 'speak', text: 'hi' } }))).scene,
    ).toBeNull();
    // v6.0：sequence / camera / 道具交互仍只对手写剧本开放
    expect(
      parseGeneratedScene(
        JSON.stringify(withBeat({ cue: { kind: 'camera', preset: 'wide' } })),
      ).scene,
    ).toBeNull();
    expect(
      parseGeneratedScene(
        JSON.stringify(withBeat({ cue: { kind: 'sequence', steps: [{ at: 0, gesture: 'nod' }], totalMs: 500 } })),
      ).scene,
    ).toBeNull();
    expect(
      parseGeneratedScene(
        JSON.stringify(withBeat({ cue: { kind: 'prop', prop: 'teacup', action: 'hold' } })),
      ).scene,
    ).toBeNull();
  });

  it('道具必须成对，且至少一句台词', () => {
    const unpaired = {
      ...VALID,
      beats: VALID.beats.filter((beat) => beat.cue.kind !== 'prop' || beat.cue.action !== 'detach'),
    };
    expect(parseGeneratedScene(JSON.stringify(unpaired)).scene).toBeNull();

    const noLine = {
      ...VALID,
      beats: VALID.beats.filter((beat) => beat.cue.kind !== 'line'),
    };
    expect(parseGeneratedScene(JSON.stringify(noLine)).scene).toBeNull();
  });

  it('节奏上下限：beat 太少、时长不足/过长、冷却过短都拒绝', () => {
    const few = { ...VALID, beats: VALID.beats.slice(0, 7) };
    expect(parseGeneratedScene(JSON.stringify(few)).scene).toBeNull();

    const short = {
      ...VALID,
      beats: VALID.beats.map((beat) => ({ ...beat, at: Math.min(beat.at, 50_000) })),
    };
    expect(parseGeneratedScene(JSON.stringify(short)).issues.join('')).toContain('不能早于');

    const long = withBeat({ at: 310_000 }, VALID.beats.length - 1);
    expect(parseGeneratedScene(JSON.stringify(long)).scene).toBeNull();

    const shortCooldown = clone({ cooldownMs: 60_000 });
    expect(parseGeneratedScene(JSON.stringify(shortCooldown)).issues.join('')).toContain('cooldownMs');
  });

  it('v6.16 M0：合法导演轨道保留；违反 camera-plan 整条拒绝', () => {
    const withDirector = clone({
      schemaVersion: 2,
      cast: ['actor:xuetuan'],
      director: {
        tempo: 'normal',
        camera: [
          { at: 0, preset: 'wide' },
          { at: 5000, preset: 'close', target: 'actor:xuetuan' },
        ],
        audio: [{ at: 2000, sound: 'bgm:theme-calm', volume: 0.2 }],
      },
    });
    const parsed = parseGeneratedScene(JSON.stringify(withDirector));
    expect(parsed.issues).toEqual([]);
    expect(parsed.scene?.director?.camera).toHaveLength(2);
    expect(parsed.scene?.director?.audio?.[0]?.sound).toBe('bgm:theme-calm');

    const tooFast = clone({
      schemaVersion: 2,
      director: {
        camera: [
          { at: 0, preset: 'wide' },
          { at: 300, preset: 'medium' },
        ],
      },
    });
    const rejected = parseGeneratedScene(JSON.stringify(tooFast));
    expect(rejected.scene).toBeNull();
    expect(rejected.issues.join('')).toContain('min-dwell');

    // beats 里仍然禁用 sound/camera，导演轨道是唯一入口
    expect(
      parseGeneratedScene(
        JSON.stringify(withBeat({ cue: { kind: 'sound', sound: 'bgm:theme-calm' } })),
      ).scene,
    ).toBeNull();
  });

  it('v6.16 M1：多幕换景保留；未登记场景组整条拒绝', () => {
    const withActs = {
      ...VALID,
      schemaVersion: 2,
      acts: [
        { id: 'act.opening', at: 0, scene: 'scene.desk-work' },
        { id: 'act.visit', at: 40_000 },
      ],
    };
    const parsed = parseGeneratedScene(JSON.stringify(withActs));
    expect(parsed.issues).toEqual([]);
    expect(parsed.scene?.acts).toHaveLength(2);

    const unknownScene = {
      ...withActs,
      acts: [
        { id: 'act.a', at: 0, scene: 'scene.unknown' },
        { id: 'act.b', at: 40_000 },
      ],
    };
    const rejected = parseGeneratedScene(JSON.stringify(unknownScene));
    expect(rejected.scene).toBeNull();
    expect(rejected.issues.join('')).toContain('scene:unknown:scene.unknown');
  });

  it('v6.16 M2：偏低分多幕降级为单幕', () => {
    const lines = VALID.beats.filter((beat) => beat.cue.kind === 'line').slice(0, 2);
    const others = VALID.beats.filter((beat) => beat.cue.kind !== 'line');
    const beats = [...others, ...lines].sort((a, b) => a.at - b.at);
    const result = parseGeneratedScene(
      JSON.stringify({
        ...VALID,
        schemaVersion: 2,
        cast: ['actor:xuetuan', 'guest:neighbor'],
        guests: [{ id: 'neighbor', model: 'vrm:builtin:feibi', entranceAt: 0, exitAt: 80_000 }],
        acts: [
          { id: 'act.a', at: 0 },
          { id: 'act.b', at: 40_000 },
        ],
        beats,
      }),
    );
    expect(result.issues).toEqual([]);
    expect(result.scene?.beats.length).toBeGreaterThan(0);
    expect(result.scene?.acts).toBeUndefined();
  });

  it('P8.6：wait 可用于场内战停顿', () => {
    expect(VALID.beats.some((beat) => beat.cue.kind === 'wait')).toBe(true);
    const parsed = parseGeneratedScene(JSON.stringify(VALID));
    expect(parsed.issues).toEqual([]);
    expect(parsed.scene?.beats).toHaveLength(12);
  });

  it('P8.4：接受 { story, scene } 包装并保留剧情元信息', () => {
    const wrapped = JSON.stringify({
      story: {
        title: '茶凉了',
        theme: '喝茶等待',
        tags: ['茶', '等待', '茶'],
        cliffhanger: '茶杯凉了还没喝',
      },
      scene: VALID,
    });
    const parsed = parseGeneratedScene(wrapped);
    expect(parsed.scene?.id).toBe('gen.tea-hello');
    expect(parsed.story).toMatchObject({
      title: '茶凉了',
      theme: '喝茶等待',
      cliffhanger: '茶杯凉了还没喝',
    });
    expect(parsed.story?.tags).toEqual(['茶', '等待']);
  });

  it('P8.4：cliffhanger 与 resolves 只能二选一；非法 story 拒绝', () => {
    const both = JSON.stringify({
      story: { title: 'x', theme: 'x', tags: ['a'], cliffhanger: 'a', resolves: 'b' },
      scene: VALID,
    });
    expect(parseGeneratedScene(both).scene).toBeNull();
    expect(parseGeneratedScene(both).issues.join('')).toContain('二选一');

    const bad = JSON.stringify({ story: { title: '' }, scene: VALID });
    expect(parseGeneratedScene(bad).scene).toBeNull();
  });
});
