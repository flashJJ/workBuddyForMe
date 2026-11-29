import { describe, expect, it } from 'vitest';
import { createDatabase } from '@wbfm/database';
import type { ServiceDeps } from '../services/base/deps';
import { resolveSelfKey } from '../self/self-key';
import { createEmotionService } from './emotion-service';

const T0 = Date.UTC(2026, 9, 12, 8, 0, 0);
const MINUTE = 60_000;

function setup(): { deps: ServiceDeps; close: () => void } {
  const db = createDatabase();
  db.prepare(
    `INSERT INTO assistants(id,name,created_at,updated_at) VALUES('a1','助手','t','t')`,
  ).run();
  db.prepare(
    `INSERT INTO assistants(id,name,created_at,updated_at) VALUES('a2','助手二','t','t')`,
  ).run();
  return { deps: { db } as ServiceDeps, close: () => db.close() };
}

describe('createEmotionService（v5.13 selfKey 归属）', () => {
  it('view 无行返回默认状态且不写库', () => {
    const { deps, close } = setup();
    const service = createEmotionService(deps);
    const state = service.view(T0);
    expect(state.mood.happiness).toBe(10);
    expect(state.relation).toEqual({ intimacy: 20, trust: 30 });
    const row = deps.db
      .prepare(`SELECT COUNT(*) AS n FROM self_emotion_states`)
      .get() as { n: number };
    expect(row.n).toBe(0);
    close();
  });

  it('record 落库，再次 view 读到同一状态', () => {
    const { deps, close } = setup();
    const service = createEmotionService(deps);
    const next = service.record(
      'a1',
      { type: 'praise', source: 'model', description: '被夸了' },
      T0,
    );
    expect(next.mood.happiness).toBe(18);
    expect(next.recentEvents).toHaveLength(1);

    const reloaded = service.view(T0);
    expect(reloaded.mood.happiness).toBe(18);
    expect(reloaded.relation.intimacy).toBe(22);
    close();
  });

  it('跨助手同一份状态：A 记录后 B 读到相同结果，事件保留来源', () => {
    const { deps, close } = setup();
    const service = createEmotionService(deps);
    service.record('a1', { type: 'praise', source: 'model' }, T0);
    const fromA = service.view(T0);
    service.record('a2', { type: 'chat', source: 'model' }, T0 + 1000);
    const fromB = service.view(T0 + 1000);
    expect(fromB.relation.intimacy).toBeGreaterThan(fromA.relation.intimacy);
    expect(fromB.recentEvents.map((event) => event.type)).toEqual(['praise', 'chat']);

    const detail = service.viewWithEvents(10, T0 + 1000);
    expect(detail.events.map((event) => event.assistantId)).toEqual(['a2', 'a1', 'a1']);
    close();
  });

  it('M4：record 同时追加事件流水，viewWithEvents 倒序返回', () => {
    const { deps, close } = setup();
    const now = new Date(T0).toISOString();
    // 事件外键引用真实消息（消息删除时 message_id 置空）
    deps.db
      .prepare(
        `INSERT INTO conversations(id,assistant_id,created_at,updated_at) VALUES('c1','a1',?,?)`,
      )
      .run(now, now);
    deps.db
      .prepare(
        `INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES('m-1','c1','assistant','hi',?)`,
      )
      .run(now);
    const service = createEmotionService(deps);
    service.record(
      'a1',
      { type: 'praise', source: 'model', emotion: 'joy', intensity: 0.7, messageId: 'm-1' },
      T0,
    );
    service.record('a1', { type: 'chat', source: 'rule' }, T0 + 1000);

    const detail = service.viewWithEvents(10, T0 + 1000);
    // v2.0：初始 24 分，首次 praise（+2/+1）即跨过 25 升「认识」，多一条 system 流水
    expect(detail.events).toHaveLength(3);
    const chatEvent = detail.events.find((e) => e.type === 'chat');
    const praiseEvent = detail.events.find((e) => e.type === 'praise');
    const levelEvent = detail.events.find((e) => e.type === 'level_up');
    expect(chatEvent).toMatchObject({
      type: 'chat',
      source: 'rule',
      emotion: null,
      messageId: null,
    });
    expect(praiseEvent).toMatchObject({
      type: 'praise',
      source: 'model',
      emotion: 'joy',
      intensity: 0.7,
      messageId: 'm-1',
    });
    expect(levelEvent).toMatchObject({ source: 'system', emotion: null, intensity: 1 });
    // 流水与快照 recentEvents 同一 soul 事件 id 一致（system 等级事件不进快照）
    expect(detail.state.recentEvents).toHaveLength(2);
    expect(detail.state.recentEvents[0]!.id).toBe(praiseEvent!.id);
    expect(detail.state.recentEvents[1]!.id).toBe(chatEvent!.id);
    close();
  });

  it('离线期间情绪在下次互动时结算衰减，关系保留', () => {
    const { deps, close } = setup();
    const service = createEmotionService(deps);
    service.record('a1', { type: 'praise', source: 'model' }, T0); // happiness 18
    // 60 分钟后又被夸：先衰减 18*0.98，再 +8
    const later = service.record('a1', { type: 'praise', source: 'model' }, T0 + MINUTE);
    expect(later.mood.happiness).toBeCloseTo(18 * 0.98 + 8, 2);
    // 亲密度两次 praise = 24，不衰减
    expect(later.relation.intimacy).toBe(24);
    close();
  });

  it('view 只读衰减不落库（读不改变持久化时刻）', () => {
    const { deps, close } = setup();
    const service = createEmotionService(deps);
    service.record('a1', { type: 'praise', source: 'model' }, T0);
    service.view(T0 + 10 * MINUTE);
    // 立刻再 view：若上次衰减被写回，happiness 会按更短时长计算；
    // 从 T0 起算两次结果应一致
    const a = service.view(T0 + 10 * MINUTE).mood.happiness;
    const b = service.view(T0 + 10 * MINUTE).mood.happiness;
    expect(a).toBeCloseTo(b, 6);
    expect(a).toBeCloseTo(18 * 0.98 ** 10, 2);
    close();
  });

  it('setNeed 持久化需求；reset 清空当前形象状态、流水与里程碑', () => {
    const { deps, close } = setup();
    const service = createEmotionService(deps);
    const withNeed = service.setNeed('comfort', T0);
    expect(withNeed.currentNeed).toBe('comfort');
    expect(service.view(T0).currentNeed).toBe('comfort');

    service.record('a1', { type: 'praise', source: 'model' }, T0 + 500);
    // praise 本身 1 条 + v2.0 首次 praise 触发的 level_up 1 条
    const beforeReset = service.viewWithEvents().events;
    expect(beforeReset.filter((e) => e.type === 'praise')).toHaveLength(1);
    expect(beforeReset.filter((e) => e.type === 'level_up')).toHaveLength(1);

    const reset = service.reset(T0 + 1000);
    expect(reset.mood.happiness).toBe(10);
    expect(reset.currentNeed).toBe('none');
    expect(service.view(T0 + 1000).relation.intimacy).toBe(20);
    expect(service.viewWithEvents().events).toHaveLength(0);
    const stateCount = deps.db
      .prepare(`SELECT COUNT(*) AS n FROM self_emotion_states WHERE self_key = ?`)
      .get(resolveSelfKey(deps)) as { n: number };
    const eventCount = deps.db
      .prepare(`SELECT COUNT(*) AS n FROM emotion_events`)
      .get() as { n: number };
    expect(stateCount.n).toBe(0);
    expect(eventCount.n).toBe(0);
    close();
  });

  it('连续 chat 小步积累亲密度（慢变量）', () => {
    const { deps, close } = setup();
    const service = createEmotionService(deps);
    let intimacy = 20;
    for (let i = 0; i < 10; i++) {
      const state = service.record('a1', { type: 'chat', source: 'model' }, T0 + i);
      intimacy = state.relation.intimacy;
    }
    expect(intimacy).toBeCloseTo(20 + 0.25 * 10, 2);
    close();
  });
});
