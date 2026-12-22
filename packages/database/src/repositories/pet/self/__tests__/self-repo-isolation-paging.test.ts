import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository } from '../../../../index';

/** 固定基准时间，避免测试依赖真实时钟 */
const T0 = '2026-11-28T00:00:00.000Z';

describe('v5.8 自我体系仓储：审计/隔离/锁定/分页', () => {
  let self: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    self = createSelfRepository(createDatabase(':memory:'));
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

  it('v5.9 策略锁定：用户文案不被 upsert 覆盖，解锁后恢复覆盖', () => {
    const key = 'self-a';
    const created = self.strategies.upsert({
      selfKey: key,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他忙时我先安静。',
    });
    expect(created.locked).toBe(false);
    expect(created.editedAt).toBeNull();

    const edited = self.strategies.update(created.id, {
      statement: '他专注时，我就在旁边待着。',
      locked: true,
      editedAt: T0,
    })!;
    expect(edited.locked).toBe(true);
    expect(edited.editedAt).toBe(T0);
    expect(edited.statement).toBe('他专注时，我就在旁边待着。');

    // 锁定后反思 hints 走 upsert：文案保留，置信度仍可更新
    self.strategies.update(created.id, { confidence: 0.8 });
    const hinted = self.strategies.upsert({
      selfKey: key,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '反思想改成别的说法。',
    });
    expect(hinted.statement).toBe('他专注时，我就在旁边待着。');
    expect(hinted.confidence).toBe(0.8);
    expect(hinted.locked).toBe(true);

    // 解锁后允许再次覆盖
    self.strategies.update(created.id, { locked: false });
    const overwritten = self.strategies.upsert({
      selfKey: key,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '解锁后的新说法。',
    });
    expect(overwritten.statement).toBe('解锁后的新说法。');
  });

  it('v5.9 记忆分页：搜索转义、两种排序与偏移', () => {
    const key = 'self-a';
    self.memories.add({ selfKey: key, kind: 'experience', content: '我陪他改 bug 到深夜。', importance: 0.4 });
    self.memories.add({ selfKey: key, kind: 'feeling', content: '他夸我提醒得及时。', importance: 0.9 });
    self.memories.add({ selfKey: key, kind: 'preference', content: '我喜欢安静的音乐。', importance: 0.6 });
    self.memories.add({ selfKey: key, kind: 'experience', content: '100% 完成的那天。', importance: 0.5 });

    const recent = self.memories.listPage(key, { limit: 2 });
    expect(recent.total).toBe(4);
    expect(recent.memories).toHaveLength(2);
    expect(recent.nextOffset).toBe(2);
    expect(recent.memories[0]!.content).toContain('100%');

    const importance = self.memories.listPage(key, { limit: 2, sort: 'importance' });
    expect(importance.memories[0]!.content).toContain('夸我');
    expect(importance.nextOffset).toBe(2);

    const secondPage = self.memories.listPage(key, { limit: 2, sort: 'importance', offset: 2 });
    expect(secondPage.nextOffset).toBeNull();

    // % 被视为字面量而不是通配符
    const percent = self.memories.listPage(key, { search: '%' });
    expect(percent.total).toBe(1);
    const none = self.memories.listPage(key, { search: '%' + '不存在' });
    expect(none.total).toBe(0);

    const filtered = self.memories.listPage(key, { kind: 'experience', status: 'active' });
    expect(filtered.total).toBe(2);
  });
});
