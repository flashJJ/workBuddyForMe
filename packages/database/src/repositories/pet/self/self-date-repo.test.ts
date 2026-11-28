import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository, type DatabaseInstance } from '../../../index';

describe('v5.10 纪念日仓储', () => {
  let db: DatabaseInstance;
  let self: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    self = createSelfRepository(db);
  });

  it('新增/读取/排序：按 month/day 升序，停用保留', () => {
    const key = 'self-dates';
    const later = self.dates.add({
      selfKey: key,
      kind: 'anniversary',
      title: '在一起的日子',
      month: 12,
      day: 24,
    });
    const earlier = self.dates.add({
      selfKey: key,
      kind: 'birthday',
      title: '她的生日',
      month: 3,
      day: 5,
      year: 2024,
      leadDays: 3,
    });
    self.dates.add({
      selfKey: key,
      kind: 'custom',
      title: '暂停的日子',
      month: 7,
      day: 1,
      enabled: false,
    });

    expect(later.leadDays).toBe(1);
    expect(later.enabled).toBe(true);
    expect(earlier.year).toBe(2024);
    expect(self.dates.count(key)).toBe(3);
    const list = self.dates.list(key);
    expect(list.map((item) => item.title)).toEqual(['她的生日', '暂停的日子', '在一起的日子']);
    expect(self.dates.findById(earlier.id)?.title).toBe('她的生日');
    expect(self.dates.findById('9999')).toBeNull();
    db.close();
  });

  it('更新/去重查询/提醒标记/删除', () => {
    const key = 'self-dates';
    const date = self.dates.add({
      selfKey: key,
      kind: 'birthday',
      title: '生日',
      month: 6,
      day: 1,
    });
    self.dates.update(date.id, { title: '新的生日', month: 6, day: 2, leadDays: 0, enabled: false });
    const updated = self.dates.findById(date.id)!;
    expect(updated.title).toBe('新的生日');
    expect(updated.day).toBe(2);
    expect(updated.leadDays).toBe(0);
    expect(updated.enabled).toBe(false);

    expect(self.dates.findByTitleMonthDay(key, '新的生日', 6, 2)?.id).toBe(date.id);
    expect(self.dates.findByTitleMonthDay(key, '新的生日', 6, 1)).toBeNull();

    self.dates.markAnnounced(date.id, '2026-06-02');
    expect(self.dates.findById(date.id)?.lastAnnouncedOn).toBe('2026-06-02');

    expect(self.dates.remove(date.id)).toBe(true);
    expect(self.dates.remove(date.id)).toBe(false);
    expect(self.dates.findById(date.id)).toBeNull();
    db.close();
  });

  it('审计按时间窗计数：额度与去重不依赖最近 200 条', () => {
    const key = 'self-dates';
    for (let i = 0; i < 205; i += 1) {
      self.events.record({
        selfKey: key,
        actor: 'self',
        action: 'initiative.send',
        createdAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
      });
    }
    self.events.prune(key, 1000);
    expect(self.events.countSince(key, ['initiative.send'], '2026-01-01T00:00:00.000Z')).toBe(205);
    expect(self.events.latestSince(key, ['initiative.send'], '2026-01-01T00:00:00.000Z')).toBe(
      '2026-01-01T00:00:59.000Z',
    );
    db.close();
  });
});
