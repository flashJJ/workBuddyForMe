import { describe, expect, it } from 'vitest';
import { createDatabase } from '../../client';
import { createEmotionStateRepository } from './emotion-state-repo';
import { createDefaultEmotionState, createDefaultRelationshipBlock } from '@wbfm/shared/schemas';
import { EMOTION_SCHEMA_VERSION } from '@wbfm/shared/constants';

const NOW = Date.UTC(2026, 9, 12, 8, 0, 0);
const SELF = 'vrm:builtin:xuetuan';

describe('emotion-state-repo（v5.13 selfKey 归属）', () => {
  it('无行时 get 返回 null、list 返回空数组', () => {
    const db = createDatabase();
    const repo = createEmotionStateRepository(db);
    expect(repo.get('missing')).toBeNull();
    expect(repo.list()).toEqual([]);
    db.close();
  });

  it('upsert 后 get/list 往返，updatedAt 列与状态毫秒时间同源', () => {
    const db = createDatabase();
    const repo = createEmotionStateRepository(db);
    const state = createDefaultEmotionState(NOW);
    state.mood.happiness = 42;

    const saved = repo.upsert(SELF, state);
    expect(saved.updatedAt).toBe(new Date(NOW).toISOString());

    const loaded = repo.get(SELF);
    expect(loaded).not.toBeNull();
    expect(loaded?.state.mood.happiness).toBe(42);
    expect(loaded?.state.schemaVersion).toBe(EMOTION_SCHEMA_VERSION);
    expect(loaded?.state.relationship).toEqual(createDefaultRelationshipBlock());
    expect(loaded?.updatedAt).toBe(saved.updatedAt);
    expect(repo.list()).toHaveLength(1);
    db.close();
  });

  it('v2.0：v1 旧行（无 relationship 块）读侧自动迁移为 v2，补默认关系块且不改原字段', () => {
    const db = createDatabase();
    const v1 = {
      schemaVersion: 1,
      mood: { happiness: 12, anger: 1, sadness: 2 },
      relation: { intimacy: 44, trust: 33 },
      currentNeed: 'none',
      counters: {},
      recentEvents: [],
      updatedAt: NOW,
    };
    db.prepare(
      `INSERT INTO self_emotion_states(self_key, state_json, updated_at)
       VALUES(?, @json, @iso)`,
    ).run(SELF, { json: JSON.stringify(v1), iso: new Date(NOW).toISOString() });

    const loaded = createEmotionStateRepository(db).get(SELF);
    expect(loaded?.state.schemaVersion).toBe(EMOTION_SCHEMA_VERSION);
    expect(loaded?.state.relationship).toEqual(createDefaultRelationshipBlock());
    expect(loaded?.state.relation).toEqual({ intimacy: 44, trust: 33 });
    expect(loaded?.state.mood.happiness).toBe(12);
    db.close();
  });

  it('重复 upsert 覆盖而非新增（每形象一行）', () => {
    const db = createDatabase();
    const repo = createEmotionStateRepository(db);
    repo.upsert(SELF, createDefaultEmotionState(NOW));
    const second = createDefaultEmotionState(NOW + 1000);
    second.relation.intimacy = 55;
    repo.upsert(SELF, second);

    expect(repo.list()).toHaveLength(1);
    expect(repo.get(SELF)?.state.relation.intimacy).toBe(55);
    db.close();
  });

  it('selfKey 不需要助手存在：换形象后旧数据仍可写入与读取', () => {
    const db = createDatabase();
    const repo = createEmotionStateRepository(db);
    expect(() => repo.upsert('vrm:user:new', createDefaultEmotionState(NOW))).not.toThrow();
    expect(repo.get('vrm:user:new')?.state.relation.trust).toBeGreaterThan(0);
    db.close();
  });

  it('delete 返回是否删除，不影响其他形象', () => {
    const db = createDatabase();
    const repo = createEmotionStateRepository(db);
    repo.upsert(SELF, createDefaultEmotionState(NOW));
    repo.upsert('vrm:user:other', createDefaultEmotionState(NOW));
    expect(repo.delete(SELF)).toBe(true);
    expect(repo.delete(SELF)).toBe(false);
    expect(repo.get(SELF)).toBeNull();
    expect(repo.get('vrm:user:other')).not.toBeNull();
    db.close();
  });

  it('损坏 JSON 行不抛错：get 回落 null、list 跳过', () => {
    const db = createDatabase();
    const repo = createEmotionStateRepository(db);
    repo.upsert(SELF, createDefaultEmotionState(NOW));
    db.prepare(
      `INSERT INTO self_emotion_states(self_key, state_json, updated_at)
       VALUES('vrm:user:bad', 'not-json', 't')`,
    ).run();

    expect(repo.get('vrm:user:bad')).toBeNull();
    expect(repo.list().map((r) => r.selfKey)).toEqual([SELF]);
    db.close();
  });
});
