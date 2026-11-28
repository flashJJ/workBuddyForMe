import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createDatabase,
  createSelfRepository,
  createSettingsRepository,
} from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { createSettingsService } from '../../../services/settings/settings-service';
import { patchVoiceSettings } from '../../../voice/voice-settings';
import { ensureSelfProfile } from '../../self-profile';
import {
  INITIATIVE_IGNORE_STREAK,
  INITIATIVE_REPLY_WINDOW_MS,
  claimSelfInitiative,
  evaluateInitiativeOutcomes,
} from '../../self-initiative';

const KEY = 'vrm:builtin:xuetuan';
const NOW = new Date('2026-11-28T12:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

describe('v5.8 主动发起结果回收', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSeedData(db);
    ensureSelfProfile(deps, { selfKey: KEY });
    const assistantId = createAssistantRepository(db).list()[0]!.id;
    db.prepare(
      `INSERT INTO conversations(id, assistant_id, created_at, updated_at)
       VALUES('c1', ?, 't', 't')`,
    ).run(assistantId);
  });

  function enable(): void {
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
      expiresAt: new Date(NOW.getTime() + 7 * 24 * HOUR).toISOString(),
    });
  }

  function recordSend(at: Date): void {
    repo.events.record({
      selfKey: KEY,
      actor: 'system',
      action: 'initiative.send',
      targetKind: 'desire',
      targetId: '1',
      summary: '测试',
      createdAt: at.toISOString(),
    });
  }

  it('结果回收：10 分钟内无用户消息记 ignored，有消息记 replied', () => {
    enable();
    recordSend(new Date(NOW.getTime() - 11 * MINUTE));
    const ignored = evaluateInitiativeOutcomes(deps, { selfKey: KEY, now: NOW });
    expect(ignored.ignored).toBe(1);
    expect(repo.events.list(KEY, 50).map((event) => event.action)).toContain('initiative.ignored');

    db.prepare(`DELETE FROM avatar_self_events`).run();
    recordSend(new Date(NOW.getTime() - 11 * MINUTE));
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, created_at)
       VALUES('m1', 'c1', 'user', '在呢', ?)`,
    ).run(new Date(NOW.getTime() - 5 * MINUTE).toISOString());
    const replied = evaluateInitiativeOutcomes(deps, { selfKey: KEY, now: NOW });
    expect(replied.replied).toBe(1);
    expect(repo.events.list(KEY, 50).map((event) => event.action)).toContain('initiative.replied');
  });

  it('任意助手的用户消息都算「有回应」（她可以穿梭对话）', () => {
    enable();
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
       VALUES('c2', 'a-other', 't', 't')`,
    ).run();
    recordSend(new Date(NOW.getTime() - 11 * MINUTE));
    // 回应发生在另一个助手的会话里：v5.12 起仍算作对她的回应
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, created_at)
       VALUES('m2', 'c2', 'user', '在呢', ?)`,
    ).run(new Date(NOW.getTime() - 5 * MINUTE).toISOString());

    const result = evaluateInitiativeOutcomes(deps, { selfKey: KEY, now: NOW });
    expect(result.replied).toBe(1);
    expect(result.ignored).toBe(0);
  });

  it('高频 blocked 不再挤占发起/结果的评估窗口', () => {
    enable();
    for (let i = 0; i < INITIATIVE_IGNORE_STREAK; i += 1) {
      repo.events.record({
        selfKey: KEY,
        actor: 'system',
        action: 'initiative.ignored',
        summary: '无回应',
        createdAt: new Date(NOW.getTime() - (i + 1) * MINUTE).toISOString(),
      });
    }
    // 塞满 200 条阻塞记录，旧口径下会把上面三条挤出窗口导致冷却失效
    for (let i = 0; i < 200; i += 1) {
      repo.events.record({
        selfKey: KEY,
        actor: 'system',
        action: 'initiative.blocked',
        summary: 'gap',
        createdAt: new Date(NOW.getTime() - (i + 45) * MINUTE).toISOString(),
      });
    }
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
  });

  it('回复窗口常量与忽略阈值稳定', () => {
    expect(INITIATIVE_REPLY_WINDOW_MS).toBe(10 * MINUTE);
    expect(INITIATIVE_IGNORE_STREAK).toBe(3);
  });
});
