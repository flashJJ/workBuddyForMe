import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository, type DatabaseInstance } from '../../../index';

/** 固定基准时间，避免测试依赖真实时钟 */
const T0 = '2026-11-28T00:00:00.000Z';
const OLD = '2026-11-01T00:00:00.000Z';
const FUTURE = '2027-01-01T00:00:00.000Z';

describe('v5.8 自我体系仓储', () => {
  let db: DatabaseInstance;
  let self: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    self = createSelfRepository(db);
  });

  it('档案幂等建档：重复 ensure 不覆盖用户编辑', () => {
    const first = self.profile.ensure({ selfKey: 'vrm:builtin:xuetuan', displayName: '雪团' });
    expect(first.displayName).toBe('雪团');
    expect(first.selfReference).toBe('我');
    expect(first.narrativeVersion).toBe(1);

    self.profile.update('vrm:builtin:xuetuan', { displayName: '雪团子', likes: ['白米饭'] });
    const again = self.profile.ensure({ selfKey: 'vrm:builtin:xuetuan', displayName: '雪团' });
    expect(again.displayName).toBe('雪团子');
    expect(again.likes).toEqual(['白米饭']);
  });

  it('档案叙事与重置：版本递增，重置保有档案行', () => {
    const key = 'vrm:builtin:xuetuan';
    self.profile.ensure({ selfKey: key, displayName: '雪团' });
    self.profile.setNarrative(key, '我记得那晚一起改 bug。', 2);
    const updated = self.profile.find(key)!;
    expect(updated.narrativeVersion).toBe(2);
    expect(updated.narrative).toContain('bug');

    self.profile.reset(key);
    const reset = self.profile.find(key)!;
    expect(reset.narrative).toBe('');
    expect(reset.narrativeVersion).toBe(1);
    expect(reset.origin).toBeNull();
    expect(reset.status).toBe('active');
  });

  it('自传体记忆：状态筛选、主体键去重、候选到期归档', () => {
    const key = 'self-a';
    const active = self.memories.add({
      selfKey: key,
      kind: 'experience',
      content: '我陪他把报错追到深夜。',
      subjectKey: 'experience:debug-night',
      importance: 0.8,
    });
    const candidate = self.memories.add({
      selfKey: key,
      kind: 'promise',
      content: '我答应过少在他忙的时候插话。',
      status: 'candidate',
      reviewRequired: true,
    });

    expect(self.memories.list(key, { status: 'active' })).toHaveLength(1);
    expect(self.memories.list(key, { status: 'candidate' })[0]!.id).toBe(candidate.id);
    expect(self.memories.findActiveBySubject(key, 'experience:debug-night')!.id).toBe(active.id);
    expect(self.memories.countByStatus(key)).toEqual({ total: 2, candidates: 1, active: 1 });

    // 把候选改成很早创建，再按 TTL 归档
    db.prepare(`UPDATE avatar_self_memories SET created_at = ? WHERE id = ?`).run(
      OLD,
      Number(candidate.id),
    );
    expect(self.memories.archiveStaleCandidates(key, T0)).toBe(1);
    expect(self.memories.findById(candidate.id)!.status).toBe('archived');

    self.memories.recordRecall(active.id);
    expect(self.memories.findById(active.id)!.recallCount).toBe(1);
    expect(self.memories.maxId(key)).toBe(Number(candidate.id));
  });

  it('心愿：open 超限自动过期最弱一条，候选尊重冷却与过期', () => {
    const key = 'self-a';
    const first = self.desires.add({
      selfKey: key,
      kind: 'want',
      content: '我想学着找一次缓存问题。',
      intensity: 0.2,
    });
    for (let i = 0; i < 20; i += 1) {
      self.desires.add({
        selfKey: key,
        kind: 'curiosity',
        content: `想知道第 ${i} 件事`,
        intensity: 0.5,
      });
    }
    expect(self.desires.countOpen(key)).toBe(20);
    expect(self.desires.findById(first.id)!.status).toBe('expired');

    const picked = self.desires.add({
      selfKey: key,
      kind: 'care',
      content: '我想问他昨晚睡够没有。',
      intensity: 0.9,
    });
    self.desires.update(picked.id, { cooldownUntil: FUTURE });
    const other = self.desires.pickActionable(key, T0)!;
    expect(other.id).not.toBe(picked.id);

    self.desires.update(picked.id, { cooldownUntil: null, expiresAt: OLD });
    expect(self.desires.expireOverdue(key, T0)).toBeGreaterThanOrEqual(1);
    expect(self.desires.findById(picked.id)!.status).toBe('expired');
  });

  it('心愿 act 计数与最近动作时间', () => {
    const key = 'self-a';
    const desire = self.desires.add({ selfKey: key, kind: 'want', content: '想出门看看' });
    const acted = self.desires.recordAct(desire.id, T0)!;
    expect(acted.actCount).toBe(1);
    expect(acted.lastActedAt).toBe(T0);
  });

  it('反思：版本落库、状态流转、只保留最近 N 条', () => {
    const key = 'self-a';
    for (let i = 0; i < 23; i += 1) {
      self.reflections.add({
        selfKey: key,
        kind: 'daily',
        summary: `第 ${i} 次反思`,
        narrativeAfter: `第 ${i} 版叙事`,
        narrativeVersion: i + 1,
        watermarkMemoryId: String(i + 1),
      });
    }
    const list = self.reflections.list(key, 100);
    expect(list).toHaveLength(20);
    const newest = list[0]!;
    expect(newest.narrativeVersion).toBe(23);
    expect(self.reflections.updateStatus(newest.id, 'pending')!.status).toBe('pending');
  });

  it('策略：同键 upsert 不重复，退役最弱一条', () => {
    const key = 'self-a';
    const created = self.strategies.upsert({
      selfKey: key,
      domain: 'timing',
      key: 'timing:quiet-when-working',
      statement: '他在专注时我先安静待着。',
    });
    const again = self.strategies.upsert({
      selfKey: key,
      domain: 'timing',
      key: 'timing:quiet-when-working',
      statement: '他在专注时我不打扰。',
    });
    expect(again.id).toBe(created.id);
    expect(again.statement).toContain('不打扰');
    expect(self.strategies.countActive(key)).toBe(1);

    const weak = self.strategies.upsert({
      selfKey: key,
      domain: 'topic',
      key: 'topic:weather',
      statement: '先聊天气。',
      confidence: 0.2,
    });
    const retired = self.strategies.retireWeakest(key)!;
    expect(retired.id).toBe(weak.id);
    expect(retired.status).toBe('retired');
    expect(self.strategies.countActive(key)).toBe(1);
  });

  it('审计：摘要截断与保留上限', () => {
    const key = 'self-a';
    for (let i = 0; i < 5; i += 1) {
      self.events.record({
        selfKey: key,
        actor: 'self',
        action: 'memory.extract',
        summary: `第 ${i} 条`,
      });
    }
    expect(self.events.list(key, 10)).toHaveLength(5);
    self.events.prune(key, 2);
    expect(self.events.list(key, 10)).toHaveLength(2);

    const long = self.events.record({
      selfKey: key,
      actor: 'self',
      action: 'initiative.send',
      summary: 'x'.repeat(200),
    });
    expect(long.summary!.length).toBe(120);
  });

  it('不同 selfKey 完全隔离', () => {
    self.profile.ensure({ selfKey: 'avatar-a', displayName: 'A' });
    self.profile.ensure({ selfKey: 'avatar-b', displayName: 'B' });
    self.memories.add({ selfKey: 'avatar-a', kind: 'feeling', content: '我今天很开心。' });
    expect(self.memories.list('avatar-a')).toHaveLength(1);
    expect(self.memories.list('avatar-b')).toHaveLength(0);
  });
});
