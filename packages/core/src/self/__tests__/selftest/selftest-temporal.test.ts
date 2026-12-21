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
import { createSettingsService } from '../../../services/settings/settings-service';
import { createSettingsRepository } from '@wbfm/database';
import { patchVoiceSettings } from '../../../voice/voice-settings';
import { ensureSelfProfile } from '../../self-profile';
import {
  INITIATIVE_IGNORE_STREAK,
  claimSelfInitiative,
  evaluateInitiativeOutcomes,
} from '../../self-initiative';
import { buildSelfTimeline } from '../../temporal/self-timeline';
import { buildTimeLines, daysTogether, resolveCompanionStartIso } from '../../temporal/self-time';
import { startOfLocalDayIso } from '../../temporal/self-date-math';
import { buildOperatorSearchBlock, buildOperatorSnapshot } from '../../operator';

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
      selfKey: KEY,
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

  it('[纪念日额度] 独立日额度（v7.13：每日 5 条）且不扣心愿额度', () => {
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
    if (first.ok && first.source === 'date') first.commit();
    const second = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(second.ok && second.source).toBe('date');
    if (second.ok && second.source === 'date') second.commit();
    const third = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(third.ok && third.source).toBe('desire');
    expect(
      repo.events.countSince(KEY, ['date.remind'], startOfLocalDayIso(NOW)),
    ).toBe(2);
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

  it('[冷却口径] 高频阻塞审计不挤占发起与结果窗口', () => {
    enable();
    for (let i = 0; i < INITIATIVE_IGNORE_STREAK; i += 1) {
      repo.events.record({
        selfKey: KEY,
        actor: 'system',
        action: 'initiative.ignored',
        summary: '无回应',
        createdAt: new Date(NOW.getTime() - (i + 1) * 60_000).toISOString(),
      });
    }
    // 冷却期心跳会写大量 blocked：旧口径按最近 200 条读取会把上面三条挤空
    for (let i = 0; i < 200; i += 1) {
      repo.events.record({
        selfKey: KEY,
        actor: 'system',
        action: 'initiative.blocked',
        summary: 'gap',
        createdAt: new Date(NOW.getTime() - (i + 45) * 60_000).toISOString(),
      });
    }
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
  });

  it('[日期提交] 未产出不落标记，提交后同一天不再重复', () => {
    enable();
    const date = repo.dates.add({
      selfKey: KEY,
      kind: 'custom',
      title: '一起看雪',
      month: 11,
      day: 28,
      leadDays: 0,
    });
    const first = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(first.ok && first.source).toBe('date');
    // 未提交（流被 abort/模型失败）：标记与审计都没写，下一次仍能补发
    expect(repo.dates.findById(date.id)?.lastAnnouncedOn).toBeNull();
    const retry = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(retry.ok && retry.source).toBe('date');
    if (retry.ok && retry.source === 'date') retry.commit();
    // 提交后：年度标记与当天额度同时生效，回落心愿
    expect(repo.dates.findById(date.id)?.lastAnnouncedOn).toBe('2026-11-28');
    const next = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(next.ok && next.source).toBe('desire');
  });

  it('[全局视野] 跨助手近况与检索；关闭自我记忆时不注入', () => {
    const assistants = createAssistantRepository(db);
    const firstId = assistants.list()[0]!.id;
    const other = assistants.create({
      id: 'a-other',
      name: '工作助理',
      emoji: null,
      color: null,
      systemPrompt: '',
      temperature: 0.7,
      topP: 1,
      maxTokens: null,
      modelId: null,
      knowledgeBaseIds: [],
      enabledTools: [],
      retrieveAlways: false,
      isBuiltin: false,
      sortOrder: 99,
    });
    const conversations = createConversationRepository(db);
    const current = conversations.create({ assistantId: firstId, title: '当前会话' });
    conversations.touch(current.id, NOW.toISOString());
    const old = conversations.create({ assistantId: other.id, title: '登录问题' });
    conversations.touch(old.id, new Date(NOW.getTime() - 60_000).toISOString());
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, created_at)
       VALUES('m-global', ?, 'user', '登录报错是因为 token 过期，重新登录就好。', ?)`,
    ).run(old.id, new Date(NOW.getTime() - 120_000).toISOString());

    const snapshot = buildOperatorSnapshot(deps, { now: NOW, conversationId: current.id });
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0]!.assistantName).toBe('工作助理');
    expect(snapshot.items[0]!.title).toBe('登录问题');

    const block = buildOperatorSearchBlock(deps, {
      query: '上次那个登录报错是怎么修的',
      now: NOW,
      conversationId: current.id,
    });
    expect(block).toContain('【你想起的片段】');
    expect(block).toContain('登录报错');

    createSettingsService(deps).update({ selfMemoryEnabled: false });
    expect(buildOperatorSnapshot(deps, { now: NOW }).items).toHaveLength(0);
    expect(
      buildOperatorSearchBlock(deps, { query: '登录报错怎么修', now: NOW }),
    ).toBeNull();
  });

  it('[回应归属] 任意助手的用户消息都算她这次发起被回应', () => {
    enable();
    const assistantId = createAssistantRepository(db).list()[0]!.id;
    db.prepare(
      `INSERT INTO conversations(id, assistant_id, created_at, updated_at)
       VALUES('c-self', ?, 't', 't')`,
    ).run(assistantId);
    createAssistantRepository(db).create({
      id: 'a-other',
      name: '另一个她',
      emoji: null,
      color: null,
      systemPrompt: '',
      temperature: 0.7,
      topP: 1,
      maxTokens: null,
      modelId: null,
      knowledgeBaseIds: [],
      enabledTools: [],
      retrieveAlways: false,
      memoryEnabled: false,
      isBuiltin: false,
      sortOrder: 99,
    });
    db.prepare(
      `INSERT INTO conversations(id, assistant_id, created_at, updated_at)
       VALUES('c-other', 'a-other', 't', 't')`,
    ).run();
    repo.events.record({
      selfKey: KEY,
      actor: 'self',
      action: 'initiative.send',
      targetKind: 'desire',
      targetId: '1',
      summary: '测试',
      createdAt: new Date(NOW.getTime() - 11 * 60_000).toISOString(),
    });
    // 回应发生在另一个助手的会话里：她可以穿梭对话，仍算作对她的回应
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, created_at)
       VALUES('m-other', 'c-other', 'user', '在呢', ?)`,
    ).run(new Date(NOW.getTime() - 5 * 60_000).toISOString());

    const outcome = evaluateInitiativeOutcomes(deps, { selfKey: KEY, now: NOW });
    expect(outcome.replied).toBe(1);
    expect(outcome.ignored).toBe(0);
  });
});
