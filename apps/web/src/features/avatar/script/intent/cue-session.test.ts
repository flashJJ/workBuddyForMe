import { describe, expect, it } from 'vitest';
import { adaptCueToIntent, type Cue } from '@wbfm/shared/schemas';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { createScriptCueSession, scriptOwner, scriptSessionIntents } from './cue-session';

function envelope(cue: Cue, activityId = 'activity-1', intentId = 'intent-1') {
  return adaptCueToIntent(cue, {
    intentId, activityId, sceneId: 'scene.test', generation: 1, createdAt: 100,
  })!;
}

describe('script cue session', () => {
  it('映射为 pet 全局资源与 play owner，不把 payload 写入 claim', () => {
    const intents = scriptSessionIntents(envelope({ kind: 'expression', tag: 'joy' }));
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({
      id: 'intent-1:face', owner: scriptOwner('activity-1'), channel: 'face',
      key: 'face', priority: 15,
      payload: { intentId: 'intent-1', activityId: 'activity-1' },
    });
    expect(JSON.stringify(intents)).not.toContain('joy');
  });

  it('冲突返回 reason 且不覆盖其他 owner；同 activity 后续 cue 可更新', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.submit({
      id: 'directive-face', owner: 'pet-directive:r1', channel: 'face', key: 'face', at: 0,
    });
    const session = createScriptCueSession(runtime);
    const first = session.submit(envelope({ kind: 'expression', tag: 'joy' }));
    expect(first).toMatchObject({ accepted: false, kind: 'conflict', reason: 'resource-owned' });
    expect(runtime.getSnapshot().claims.find((claim) => claim.key === 'face')?.owner)
      .toBe('pet-directive:r1');

    runtime.release('pet-directive:r1');
    expect(session.submit(envelope({ kind: 'expression', tag: 'joy' })).accepted).toBe(true);
    expect(session.submit(envelope(
      { kind: 'expression', tag: 'smirk' }, 'activity-1', 'intent-2',
    )).accepted).toBe(true);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    expect(runtime.getSnapshot().claims[0]).toMatchObject({
      key: 'face', owner: scriptOwner('activity-1'), intentId: 'intent-2:face',
    });
  });

  it('release 只结束本 activity owner，不误释放其他剧本或 directive', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    const session = createScriptCueSession(runtime);
    session.submit(envelope({ kind: 'speak', text: 'a' }, 'play-a', 'i-a'));
    session.submit(envelope({ kind: 'expression', tag: 'joy' }, 'play-b', 'i-b'));
    runtime.submit({
      id: 'directive-camera', owner: 'pet-directive:r1', channel: 'camera', at: 0,
    });
    session.release('play-a');
    const claims = runtime.getSnapshot().claims;
    expect(claims.map((claim) => [claim.key, claim.owner])).toEqual([
      ['face', scriptOwner('play-b')], ['camera', 'pet-directive:r1'],
    ]);
  });
});
