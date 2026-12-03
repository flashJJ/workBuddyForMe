import { describe, expect, it, afterEach } from 'vitest';
import { SESSION_PRIORITY, type Cue } from '@wbfm/shared/schemas';
import { FRAME_PRIORITY } from '@/features/avatar/animation/frame/regions';
import { buildScriptCast } from '../script/script-cast';
import { performanceSession, sessionProblemEntries } from './performance-session';
import { cueToIntents } from './script-intents';
import { resetSessionWriters } from './session-writers';

const cast = buildScriptCast(['actor:xuetuan', 'rankaluli']);

describe('v6.13 M0：会话优先级与帧台账对齐', () => {
  it('SESSION_PRIORITY 与 FRAME_PRIORITY 数值完全一致', () => {
    expect(SESSION_PRIORITY).toEqual(FRAME_PRIORITY);
  });
});

describe('v6.13 M0/M2：剧本 cue → 会话意图', () => {
  afterEach(() => {
    performanceSession.reset();
    resetSessionWriters();
  });

  it('动作类 cue 走骨相通道，优先级取 script；未知 actor 直接降级', () => {
    const [motion] = cueToIntents({ kind: 'motion', motion: 'motion.clap' } as Cue, cast, 1200);
    expect(motion).toMatchObject({
      channel: 'body',
      owner: 'script',
      at: 1200,
      regions: ['upperBody'],
      priority: SESSION_PRIORITY.script,
    });

    const [unknown] = cueToIntents(
      { kind: 'pose', preset: 'stand', actor: 'actor:ghost' } as Cue,
      cast,
      0,
    );
    expect(unknown?.degraded?.reason).toBe('actor:actor:ghost');
  });

  it('场景组按席位独占；未登记场景组降级', () => {
    const [show] = cueToIntents(
      { kind: 'scene', scene: 'scene.desk-work', action: 'show' } as Cue,
      cast,
      0,
    );
    expect(show).toMatchObject({ channel: 'scene', key: 'scene:center' });

    const [missing] = cueToIntents(
      { kind: 'scene', scene: 'scene.unknown', action: 'show' } as Cue,
      cast,
      0,
    );
    expect(missing).toMatchObject({ channel: 'scene', degraded: { reason: 'scene:scene.unknown' } });
  });

  it('道具/缩放按席位、镜头/音频按单例键；未定义通道的 cue 不进会话', () => {
    const [prop] = cueToIntents({ kind: 'prop', prop: 'teacup', action: 'hold' } as Cue, cast, 0);
    expect(prop?.key).toBe('prop:center');

    const [scale] = cueToIntents({ kind: 'scale', to: 1.2 } as Cue, cast, 0);
    expect(scale?.key).toBe('scale:center');

    const [camera] = cueToIntents({ kind: 'camera', preset: 'wide' } as Cue, cast, 0);
    expect(camera).toMatchObject({ channel: 'camera', key: 'camera' });

    const [sound] = cueToIntents({ kind: 'sound', sound: 'bgm.calm' } as Cue, cast, 0);
    expect(sound).toMatchObject({ channel: 'audio', key: 'audio' });

    expect(cueToIntents({ kind: 'wait', ms: 100 } as Cue, cast, 0)).toEqual([]);
  });

  it('v6.13 M2：未登记道具/客串进降级清单，不静默替换', () => {
    performanceSession.begin('show.t');
    const [prop] = cueToIntents({ kind: 'prop', prop: 'not-a-prop', action: 'hold' } as Cue, cast, 0);
    const propDecision = performanceSession.submit(prop!);
    expect(propDecision.accepted).toBe(false);
    expect(propDecision.entry).toMatchObject({ kind: 'degraded', reason: 'prop:not-a-prop' });
    expect(sessionProblemEntries()).toContainEqual({ kind: 'prop', id: 'not-a-prop' });

    const [guest] = cueToIntents(
      { kind: 'motion', motion: 'motion.clap', actor: 'guest:ghost' } as Cue,
      cast,
      0,
    );
    performanceSession.submit(guest!);
    expect(sessionProblemEntries()).toContainEqual({ kind: 'guest', id: 'ghost' });
  });
});

describe('v6.13 M0/M2：窗口级会话单例', () => {
  afterEach(() => {
    performanceSession.reset();
    resetSessionWriters();
  });

  it('剧本先占骨区时 presence 行为记冲突，且同因冲突只记一条', () => {
    performanceSession.begin('show.t');
    performanceSession.submit({
      id: 'script-body',
      owner: 'script',
      channel: 'body',
      regions: ['upperBody'],
      priority: SESSION_PRIORITY.script,
      at: 0,
    });
    performanceSession.submitBehavior('presence', 'behavior.idle');
    performanceSession.submitBehavior('presence', 'behavior.idle');

    const snapshot = performanceSession.snapshot();
    expect(snapshot.sceneId).toBe('show.t');
    expect(snapshot.claims.find((claim) => claim.key === 'body:upperBody')?.owner).toBe('script');
    expect(snapshot.entries.filter((entry) => entry.kind === 'conflict')).toHaveLength(1);
  });

  it('v6.13 M2：presence 行为经 body writer 落到控制器替身', () => {
    performanceSession.begin('show.t');
    const played: string[] = [];
    performanceSession.bind({ body: (intent) => played.push(String(intent.payload)) });
    performanceSession.submitBehavior('presence', 'behavior.work-focus');
    expect(played).toEqual(['behavior.work-focus']);
  });

  it('v6.13 M4：快照缓存引用稳定，提交后通知订阅者', () => {
    performanceSession.begin('show.subscribe');
    const before = performanceSession.getSnapshot();
    expect(performanceSession.getSnapshot()).toBe(before);

    let calls = 0;
    const unsubscribe = performanceSession.subscribe(() => {
      calls += 1;
    });
    performanceSession.submit({
      id: 'm4-prop',
      owner: 'script',
      channel: 'prop',
      key: 'prop:center',
      at: 0,
    });
    unsubscribe();
    expect(calls).toBe(1);
    expect(performanceSession.getSnapshot()).not.toBe(before);
  });

  it('收场清空归属保留场景号；reset 清空全部', () => {
    performanceSession.begin('show.t');
    performanceSession.submit({
      id: 'prop-1',
      owner: 'script',
      channel: 'prop',
      key: 'prop:center',
      at: 0,
    });

    performanceSession.end();
    const ended = performanceSession.snapshot();
    expect(ended.sceneId).toBe('show.t');
    expect(ended.claims).toEqual([]);
    expect(ended.applied).toBe(0);

    performanceSession.reset();
    expect(performanceSession.snapshot().sceneId).toBeNull();
  });
});
