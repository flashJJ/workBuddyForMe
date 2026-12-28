import { beforeEach, describe, expect, it } from 'vitest';
import { SELF_EXPRESSION_DAILY_MAX } from '@wbfm/shared/constants';
import { createDatabase, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { ensureSelfProfile } from '../self-profile';
import {
  addSelfDesire,
  claimSelfExpression,
  listSelfDesires,
  selfExpressStats,
  setSelfDesireStatus,
} from '../self-desire';

const KEY = 'vrm:builtin:xuetuan';
const NOW = new Date('2026-11-28T12:00:00.000Z');

describe('v5.8 心愿与自发表达', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  function seedDesire(intensity = 0.8, content = '我想问他昨晚睡够没有。') {
    return repo.desires.add({
      selfKey: KEY,
      kind: 'care',
      content,
      intensity,
      source: 'extract',
      expiresAt: new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
  }

  it('新增/列表/状态流转并写审计', () => {
    const added = addSelfDesire(deps, {
      selfKey: KEY,
      kind: 'want',
      content: '  我想学着找一次缓存问题。  ',
      intensity: 0.7,
      now: NOW,
    });
    expect(added.content).toBe('我想学着找一次缓存问题。');
    expect(added.source).toBe('manual');
    expect(listSelfDesires(deps, { selfKey: KEY })).toHaveLength(1);

    const satisfied = setSelfDesireStatus(deps, added.id, 'satisfied', { selfKey: KEY })!;
    expect(satisfied.status).toBe('satisfied');
    const actions = repo.events.list(KEY, 20).map((item) => item.action);
    expect(actions).toContain('desire.create');
    expect(actions).toContain('desire.satisfy');
  });

  it('开关关闭 / 无档案 / 强度不足时不表达', () => {
    createSettingsService(deps).update({ selfIdleExpressionEnabled: false });
    const high = seedDesire(0.9);
    expect(claimSelfExpression(deps, { selfKey: KEY, now: NOW })).toBeNull();

    createSettingsService(deps).update({ selfIdleExpressionEnabled: true });
    repo.profile.update(KEY, { status: 'paused' });
    expect(claimSelfExpression(deps, { selfKey: KEY, now: NOW })).toBeNull();

    repo.profile.update(KEY, { status: 'active' });
    repo.desires.update(high.id, { status: 'dropped' });
    seedDesire(0.4, '我想知道窗外那片云去哪了。');
    expect(claimSelfExpression(deps, { selfKey: KEY, now: NOW })).toBeNull();
  });

  it('成功领取：记录动作、写审计，20 分钟内不再表达', () => {
    seedDesire();
    const first = claimSelfExpression(deps, { selfKey: KEY, now: NOW })!;
    expect(first.content).toContain('睡够');
    expect(repo.desires.findById(first.id)!.actCount).toBe(1);
    const actions = repo.events.list(KEY, 20).map((item) => item.action);
    expect(actions).toContain('desire.express');
    expect(selfExpressStats(deps, { selfKey: KEY, now: NOW }).expressedToday).toBe(1);

    expect(claimSelfExpression(deps, { selfKey: KEY, now: NOW })).toBeNull();
    const later = new Date(NOW.getTime() + 21 * 60 * 1000);
    expect(claimSelfExpression(deps, { selfKey: KEY, now: later })).not.toBeNull();
  });

  it('每日 48 次上限：额度用尽后静默', () => {
    seedDesire();
    for (let i = 0; i < SELF_EXPRESSION_DAILY_MAX; i += 1) {
      repo.events.record({
        selfKey: KEY,
        actor: 'self',
        action: 'desire.express',
        targetKind: 'desire',
        summary: `第 ${i} 次`,
      });
    }
    // 统一挪到同一 UTC 日的一小时前：间隔够、但额度已满
    db.prepare(`UPDATE avatar_self_events SET created_at = ? WHERE action = 'desire.express'`).run(
      new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
    );
    expect(claimSelfExpression(deps, { selfKey: KEY, now: NOW })).toBeNull();
  });

  it('每日额度按本地日界统计：东八区凌晨不把前一天算作今天', () => {
    const previousTz = process.env.TZ;
    process.env.TZ = 'Asia/Shanghai';
    try {
      const yesterdayEvening = new Date(2026, 10, 28, 20, 0, 0);
      const todayEarly = new Date(2026, 10, 29, 1, 0, 0);
      seedDesire();
      for (let i = 0; i < SELF_EXPRESSION_DAILY_MAX; i += 1) {
        repo.events.record({
          selfKey: KEY,
          actor: 'self',
          action: 'desire.express',
          targetKind: 'desire',
          summary: `昨日 ${i}`,
        });
      }
      db.prepare(`UPDATE avatar_self_events SET created_at = ? WHERE action = 'desire.express'`).run(
        yesterdayEvening.toISOString(),
      );
      expect(selfExpressStats(deps, { selfKey: KEY, now: todayEarly }).expressedToday).toBe(0);
      expect(claimSelfExpression(deps, { selfKey: KEY, now: todayEarly })).not.toBeNull();
      expect(selfExpressStats(deps, { selfKey: KEY, now: todayEarly }).expressedToday).toBe(1);
    } finally {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    }
  });

  it('过期心愿不参与表达，并自动标记 expired', () => {
    const expired = repo.desires.add({
      selfKey: KEY,
      kind: 'curiosity',
      content: '我想知道那本书的结局。',
      intensity: 0.9,
      source: 'extract',
      expiresAt: '2026-11-01T00:00:00.000Z',
    });
    expect(claimSelfExpression(deps, { selfKey: KEY, now: NOW })).toBeNull();
    expect(repo.desires.findById(expired.id)!.status).toBe('expired');
  });
});
