import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createDatabase,
  createRelationshipMilestoneRepository,
  createSelfRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { createSettingsService } from '../../../services/settings/settings-service';
import { createSettingsRepository } from '@wbfm/database';
import { patchVoiceSettings } from '../../../voice/voice-settings';
import { ensureSelfProfile } from '../../self-profile';
import { claimSelfInitiative } from '../../self-initiative';
import { buildSelfTimeline } from '../../temporal/self-timeline';
import { buildTimeLines, daysTogether, resolveCompanionStartIso } from '../../temporal/self-time';
import { startOfLocalDayIso } from '../../temporal/self-date-math';

const KEY = 'vrm:builtin:xuetuan';
const NOW = new Date(2026, 10, 28, 12, 0, 0);

describe('v5.10 自测：时间感与纪念日', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSeedData(db);
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  function enable(now = NOW): void {
    createSettingsService(deps).update({
      selfInitiativeEnabled: true,
      selfInitiativeDailyLimit: 3,
      selfInitiativeMinGapMinutes: 180,
    });
    patchVoiceSettings(createSettingsRepository(db), { proactiveEnabled: true });
    repo.desires.add({
      selfKey: KEY,
      kind: 'care',
      content: '我想问他昨晚睡够没有。',
      intensity: 0.8,
      source: 'extract',
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
  }

  it('[时间感口径] day_1 优先，缺里程碑时回落档案创建日', () => {
    const assistantId = createAssistantRepository(db).list()[0]!.id;
    createRelationshipMilestoneRepository(db).achieve({
      assistantId,
      milestoneKey: 'day_1',
      achievedAt: new Date(2026, 10, 1, 9).toISOString(),
    });
    const withMilestone = buildTimeLines(deps, { selfKey: KEY, now: NOW })[0]!;
    expect(withMilestone).toContain('第 28 天');

    db.prepare(`DELETE FROM relationship_milestones`).run();
    db.prepare(`UPDATE avatar_selves SET created_at = ? WHERE self_key = ?`).run(
      new Date(2026, 10, 20, 9).toISOString(),
      KEY,
    );
    const profile = repo.profile.find(KEY)!;
    expect(daysTogether(resolveCompanionStartIso(deps, KEY, profile), NOW)).toBe(9);
    expect(buildTimeLines(deps, { selfKey: KEY, now: NOW })[0]).toContain('第 9 天');
  });

  it('[纪念日额度] 独立日额度且不扣心愿额度', () => {
    enable();
    for (const title of ['生日', '纪念日']) {
      repo.dates.add({
        selfKey: KEY,
        kind: 'custom',
        title,
        month: 11,
        day: 28,
        leadDays: 0,
      });
    }
    const first = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(first.ok && first.source).toBe('date');
    const second = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(second.ok && second.source).toBe('desire');
    expect(
      repo.events.countSince(KEY, ['date.remind'], startOfLocalDayIso(NOW)),
    ).toBe(1);
  });

  it('[周一回顾] 每周一次并占心愿额度', () => {
    const monday = new Date(2026, 10, 30, 10, 0, 0);
    enable(monday);
    repo.events.record({
      selfKey: KEY,
      actor: 'system',
      action: 'initiative.replied',
      summary: '上周回应',
      createdAt: new Date(2026, 10, 29, 10).toISOString(),
    });
    const first = claimSelfInitiative(deps, { selfKey: KEY, now: monday });
    expect(first.ok && first.source).toBe('review');
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: monday })).toEqual({
      ok: false,
      reason: 'gap',
    });
  });

  it('[时间线只读] 删除来源后条目消失', () => {
    const date = repo.dates.add({
      selfKey: KEY,
      kind: 'birthday',
      title: '她的生日',
      month: 12,
      day: 1,
    });
    repo.memories.add({
      selfKey: KEY,
      kind: 'experience',
      content: '我陪他跑过一次自测。',
      importance: 0.8,
    });
    const before = buildSelfTimeline(deps, { selfKey: KEY });
    expect(
      before.entries.some((entry) => entry.kind === 'date' && entry.refId === date.id),
    ).toBe(true);
    expect(before.entries.some((entry) => entry.kind === 'memory')).toBe(true);

    repo.dates.remove(date.id);
    const after = buildSelfTimeline(deps, { selfKey: KEY });
    expect(
      after.entries.some((entry) => entry.kind === 'date' && entry.refId === date.id),
    ).toBe(false);
  });
});
