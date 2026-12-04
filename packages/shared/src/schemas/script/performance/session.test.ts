import { describe, expect, it } from 'vitest';
import {
  applySessionIntent,
  createPerformanceSession,
  sessionSnapshot,
  SESSION_PRIORITY,
  type SessionIntent,
} from './session';

const intent = (over: Partial<SessionIntent> & Pick<SessionIntent, 'id' | 'channel'>): SessionIntent => ({
  owner: 'script',
  at: 0,
  ...over,
});

describe('v6.13 演出会话仲裁（M0）', () => {
  it('骨相：低优先级不抢、高优先级可覆盖；同优先级先到先得', () => {
    let state = createPerformanceSession('show.a');
    const idle = applySessionIntent(
      state,
      intent({ id: 'i1', channel: 'body', regions: ['upperBody'], priority: SESSION_PRIORITY.idle }),
    );
    state = idle.state;
    expect(idle.accepted).toBe(true);

    const behavior = applySessionIntent(
      state,
      intent({ id: 'i2', channel: 'body', regions: ['upperBody'], priority: SESSION_PRIORITY.motion, at: 100 }),
    );
    state = behavior.state;
    expect(behavior.accepted).toBe(true);
    expect(state.claims['body:upperBody']?.owner).toBe('script');

    // 更晚的同优先级意图抢不过先到的
    const late = applySessionIntent(
      state,
      intent({ id: 'i3', channel: 'body', regions: ['upperBody'], at: 200, owner: 'presence' }),
    );
    expect(late.accepted).toBe(false);
    expect(late.state.entries.at(-1)).toMatchObject({
      kind: 'conflict',
      owner: 'presence',
      other: 'script',
      region: 'upperBody',
    });

    // 更早的意图（补投）可以把区域拿回去
    const early = applySessionIntent(
      late.state,
      intent({ id: 'i4', channel: 'body', regions: ['upperBody'], at: 50, owner: 'presence' }),
    );
    expect(early.accepted).toBe(true);
    expect(early.state.claims['body:upperBody']?.owner).toBe('presence');
  });

  it('骨相：同 owner 可更新，不产生冲突；冲突条目去重', () => {
    let state = createPerformanceSession();
    for (const at of [0, 100, 200]) {
      state = applySessionIntent(
        state,
        intent({ id: `own-${at}`, channel: 'body', regions: ['upperBody'], at }),
      ).state;
    }
    expect(state.entries).toHaveLength(0);

    // 另一 owner 连续两次抢同一区域：只记一条冲突
    for (const at of [300, 400]) {
      state = applySessionIntent(
        state,
        intent({ id: `other-${at}`, channel: 'body', regions: ['upperBody'], at, owner: 'presence' }),
      ).state;
    }
    expect(state.entries.filter((entry) => entry.kind === 'conflict')).toHaveLength(1);
  });

  it('资源通道：同键独占，第二个 owner 记冲突；同 owner 可更新', () => {
    let state = createPerformanceSession();
    const first = applySessionIntent(
      state,
      intent({ id: 's1', channel: 'scene', key: 'scene:center', payload: 'scene.desk-work' }),
    );
    state = first.state;
    expect(first.accepted).toBe(true);

    const second = applySessionIntent(
      state,
      intent({ id: 's2', channel: 'scene', key: 'scene:center', owner: 'presence' }),
    );
    expect(second.accepted).toBe(false);
    expect(second.state.entries[0]).toMatchObject({
      kind: 'conflict',
      channel: 'scene',
      owner: 'presence',
      other: 'script',
      reason: 'resource-owned',
    });

    const update = applySessionIntent(
      second.state,
      intent({ id: 's3', channel: 'scene', key: 'scene:center', payload: 'scene.study-room', at: 50 }),
    );
    expect(update.accepted).toBe(true);
  });

  it('scene/prop/scale 缺资源键直接降级；camera/audio 有缺省键', () => {
    let state = createPerformanceSession();
    const missing = applySessionIntent(state, intent({ id: 'm1', channel: 'scene' }));
    state = missing.state;
    expect(missing.accepted).toBe(false);
    expect(state.entries[0]).toMatchObject({ kind: 'degraded', reason: 'missing-key' });

    const camera = applySessionIntent(state, intent({ id: 'c1', channel: 'camera', payload: 'wide' }));
    expect(camera.accepted).toBe(true);
    expect(camera.state.claims.camera?.owner).toBe('script');
  });

  it('已降级意图只记清单，不占资源；快照可读', () => {
    let state = createPerformanceSession('show.b');
    state = applySessionIntent(
      state,
      intent({
        id: 'd1',
        channel: 'body',
        owner: 'script',
        at: 500,
        degraded: { reason: 'behavior.sleep', kind: 'behavior' },
      }),
    ).state;
    expect(state.claims).toEqual({});
    const snapshot = sessionSnapshot(state);
    expect(snapshot.sceneId).toBe('show.b');
    expect(snapshot.act).toBeNull();
    expect(sessionSnapshot(state, 'act.opening').act).toBe('act.opening');
    expect(snapshot.entries[0]).toMatchObject({ kind: 'degraded', reason: 'behavior.sleep' });
    expect(snapshot.rejected).toBe(1);
  });

  it('body 意图必须有区域，否则降级', () => {
    const result = applySessionIntent(
      createPerformanceSession(),
      intent({ id: 'b1', channel: 'body' }),
    );
    expect(result.accepted).toBe(false);
    expect(result.state.entries[0]).toMatchObject({ kind: 'degraded', reason: 'missing-regions' });
  });
});
