import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createRelationshipMilestoneRepository,
  createSelfRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { ensureSelfProfile } from '../../self-profile';
import {
  buildSelfTemporal,
  buildWeeklyReview,
  isMonday,
  weekKeyOf,
} from '../../temporal/self-review';

const KEY = 'vrm:builtin:xuetuan';
const DAY = 24 * 60 * 60 * 1000;

describe('v5.10 每周回顾', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    ensureSeedData(db);
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  it('近 7 天窗口：记忆、里程碑、主动发起与回应', () => {
    const now = new Date();
    const repo = createSelfRepository(db);
    const recent = repo.memories.add({
      selfKey: KEY,
      kind: 'experience',
      content: '这周一起修好了登录。',
      importance: 0.8,
    });
    const old = repo.memories.add({
      selfKey: KEY,
      kind: 'experience',
      content: '很久以前的事。',
      importance: 0.8,
    });
    db.prepare(`UPDATE avatar_self_memories SET created_at = ? WHERE id = ?`).run(
      new Date(now.getTime() - DAY).toISOString(),
      Number(recent.id),
    );
    db.prepare(`UPDATE avatar_self_memories SET created_at = ? WHERE id = ?`).run(
      new Date(now.getTime() - 30 * DAY).toISOString(),
      Number(old.id),
    );

    const assistantId = createAssistantRepository(db).list()[0]!.id;
    const milestones = createRelationshipMilestoneRepository(db);
    milestones.achieve({
      selfKey: KEY,
      assistantId,
      milestoneKey: 'day_30',
      achievedAt: new Date(now.getTime() - 2 * DAY).toISOString(),
    });
    milestones.achieve({
      selfKey: KEY,
      assistantId,
      milestoneKey: 'day_1',
      achievedAt: new Date(now.getTime() - 60 * DAY).toISOString(),
    });

    repo.events.record({
      selfKey: KEY,
      actor: 'self',
      action: 'initiative.send',
      summary: '这周找过他',
      createdAt: new Date(now.getTime() - DAY).toISOString(),
    });
    repo.events.record({
      selfKey: KEY,
      actor: 'system',
      action: 'initiative.replied',
      summary: '他回应了',
      createdAt: new Date(now.getTime() - DAY).toISOString(),
    });
    repo.events.record({
      selfKey: KEY,
      actor: 'self',
      action: 'initiative.send',
      summary: '很久以前找过',
      createdAt: new Date(now.getTime() - 20 * DAY).toISOString(),
    });

    expect(buildWeeklyReview(deps, { selfKey: KEY, now })).toEqual({
      memories: 1,
      milestones: 1,
      initiatives: 1,
      replies: 1,
    });
  });

  it('temporal：相处天数、上次聊天与下一个日子', () => {
    const now = new Date();
    const assistantId = createAssistantRepository(db).list()[0]!.id;
    createRelationshipMilestoneRepository(db).achieve({
      selfKey: KEY,
      assistantId,
      milestoneKey: 'day_1',
      achievedAt: new Date(now.getTime() - 9 * DAY).toISOString(),
    });
    const conversations = createConversationRepository(db);
    const conversation = conversations.create({ assistantId, title: '上次' });
    conversations.touch(conversation.id, new Date(now.getTime() - DAY).toISOString());
    // 相对当天 +3 天取日子，避免「下月 1 号」在月末恰好超出 30 天窗口
    const upcoming = new Date(now.getTime() + 3 * DAY);
    createSelfRepository(db).dates.add({
      selfKey: KEY,
      kind: 'birthday',
      title: '她的生日',
      month: upcoming.getMonth() + 1,
      day: upcoming.getDate(),
      leadDays: 1,
    });

    const temporal = buildSelfTemporal(deps, { selfKey: KEY, now });
    expect(temporal.daysTogether).toBe(10);
    expect(temporal.lastChatAt).toBeTruthy();
    expect(temporal.nextDate?.title).toBe('她的生日');
    expect(temporal.weekly.initiatives).toBe(0);
  });

  it('周一与本周键：周日归到上一周一', () => {
    expect(isMonday(new Date(2026, 10, 30, 10))).toBe(true);
    expect(weekKeyOf(new Date(2026, 10, 30, 10))).toBe('2026-11-30');
    expect(weekKeyOf(new Date(2026, 11, 1, 10))).toBe('2026-11-30');
    expect(weekKeyOf(new Date(2026, 11, 6, 10))).toBe('2026-11-30');
    expect(weekKeyOf(new Date(2026, 11, 7, 10))).toBe('2026-12-07');
  });
});
