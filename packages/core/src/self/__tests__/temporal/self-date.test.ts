import { beforeEach, describe, expect, it } from 'vitest';
import { SELF_DATE_MAX_TOTAL } from '@wbfm/shared/constants';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import {
  createSelfDate,
  deleteSelfDate,
  findDueSelfDate,
  listSelfDateViews,
  markSelfDateAnnounced,
  nextSelfDateOccurrence,
  updateSelfDate,
} from '../../temporal/self-date';

const KEY = 'self-dates';

function dateAt(month: number, day: number, _year = 2026) {
  return {
    id: '1',
    selfKey: KEY,
    kind: 'custom' as const,
    title: '日子',
    month,
    day,
    year: null,
    leadDays: 1,
    enabled: true,
    lastAnnouncedOn: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('v5.10 纪念日计算', () => {
  it('跨年：12 月 31 日之后的下一次是明年', () => {
    const passed = nextSelfDateOccurrence(dateAt(12, 31), new Date(2027, 0, 1, 9));
    expect(passed?.daysUntil).toBe(364);
    expect(passed?.on.getFullYear()).toBe(2027);
  });

  it('提前窗口跨年：12 月 30 日看 1 月 1 日是 2 天后', () => {
    const next = nextSelfDateOccurrence(dateAt(1, 1), new Date(2026, 11, 30, 9));
    expect(next?.daysUntil).toBe(2);
    expect(next?.on.getFullYear()).toBe(2027);
  });

  it('2 月 29 日：平年回落到 2 月 28 日', () => {
    const next = nextSelfDateOccurrence(dateAt(2, 29), new Date(2026, 1, 28, 9));
    expect(next?.daysUntil).toBe(0);
    expect(next?.on.getMonth()).toBe(1);
    expect(next?.on.getDate()).toBe(28);
  });

  it('未来起始年之前不计算下一次发生', () => {
    expect(nextSelfDateOccurrence({ ...dateAt(5, 1), year: 2028 }, new Date(2026, 10, 28))).toBeNull();
  });

  it('有起始年时给出第 N 个', () => {
    const next = nextSelfDateOccurrence({ ...dateAt(12, 1), year: 2024 }, new Date(2026, 10, 28));
    expect(next?.ordinal).toBe(3);
  });
});

describe('v5.10 纪念日 CRUD', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
  });

  it('创建、校验、排序与审计', () => {
    const first = createSelfDate(
      deps,
      { kind: 'birthday', title: '她的生日', month: 12, day: 1, year: 2024 },
      { selfKey: KEY, now: new Date(2026, 10, 28) },
    );
    const second = createSelfDate(
      deps,
      { title: '明天', month: 11, day: 29, leadDays: 0 },
      { selfKey: KEY, now: new Date(2026, 10, 28) },
    );
    const list = listSelfDateViews(deps, { selfKey: KEY, now: new Date(2026, 10, 28) });
    expect(list.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(list[0]!.daysUntil).toBe(1);
    expect(list[1]!.ordinal).toBe(3);

    const events = db
      .prepare(`SELECT action, summary FROM avatar_self_events ORDER BY id ASC`)
      .all() as Array<{ action: string; summary: string }>;
    expect(events.map((item) => item.action)).toEqual(['date.create', 'date.create']);
    expect(events[0]!.summary).toBe('她的生日');

    expect(() =>
      createSelfDate(deps, { title: '不存在', month: 2, day: 30 }, { selfKey: KEY }),
    ).toThrow();
    expect(() =>
      createSelfDate(deps, { title: '空', month: 1, day: 1, leadDays: 9 }, { selfKey: KEY }),
    ).toThrow();
  });

  it('上限 100 条（v7.13）：超出返回 limit', () => {
    for (let i = 0; i < SELF_DATE_MAX_TOTAL; i += 1) {
      createSelfDate(deps, { title: `日子 ${i}`, month: 1, day: 1 }, { selfKey: KEY });
    }
    try {
      createSelfDate(deps, { title: '超出上限', month: 1, day: 1 }, { selfKey: KEY });
      throw new Error('should throw');
    } catch (error) {
      expect((error as { details?: { reason?: string } }).details?.reason).toBe('limit');
    }
  });

  it('更新、删除与提醒去重', () => {
    const created = createSelfDate(
      deps,
      { title: '一起看雪', month: 11, day: 29, leadDays: 1 },
      { selfKey: KEY, now: new Date(2026, 10, 28) },
    );
    const due = findDueSelfDate(deps, { selfKey: KEY, now: new Date(2026, 10, 28) });
    expect(due?.id).toBe(created.id);

    markSelfDateAnnounced(deps, created.id, due!.nextOn!);
    expect(findDueSelfDate(deps, { selfKey: KEY, now: new Date(2026, 10, 28) })).toBeNull();

    const updated = updateSelfDate(
      deps,
      created.id,
      { title: '一起看第一场雪', month: 12, day: 1, year: 2026, leadDays: 3 },
      { selfKey: KEY, now: new Date(2026, 10, 28) },
    );
    expect(updated?.title).toBe('一起看第一场雪');
    expect(updated?.leadDays).toBe(3);
    expect(updated?.year).toBe(2026);

    expect(deleteSelfDate(deps, created.id, { selfKey: KEY })).toBe(true);
    expect(deleteSelfDate(deps, created.id, { selfKey: KEY })).toBe(false);
    expect(listSelfDateViews(deps, { selfKey: KEY })).toEqual([]);
  });
});
