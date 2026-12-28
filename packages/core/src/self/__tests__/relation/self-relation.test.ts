import { beforeEach, describe, expect, it } from 'vitest';
import { SELF_RELATION_DAILY_MAX } from '@wbfm/shared/constants';
import {
  createAssistantRepository,
  createDatabase,
  createEmotionEventRepository,
  createRelationshipMilestoneRepository,
  createSelfRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import { ensureSeedData } from '../../../services/base/seed';
import type { ServiceDeps } from '../../../services/base/deps';
import { createSettingsService } from '../../../services/settings/settings-service';
import { ensureSelfProfile } from '../../self-profile';
import { listSelfEvents } from '../../self-panel';
import { runSelfRelationWrite } from '../../relation';

const KEY = 'vrm:builtin:xuetuan';
const T0 = new Date('2026-11-28T10:00:00.000Z');
const T1 = new Date('2026-11-29T10:00:00.000Z');

describe('v5.9 关系/情绪写入自我记忆', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let assistantId: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    ensureSeedData(db);
    assistantId = createAssistantRepository(db).list()[0]!.id;
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  function achieve(milestoneKey: string, at = T0.toISOString()) {
    createRelationshipMilestoneRepository(db).achieve({
      selfKey: KEY,
      assistantId,
      milestoneKey,
      achievedAt: at,
    });
  }

  it('里程碑写入一条关系记忆，并写 memory.relation 审计', () => {
    achieve('day_1');
    const result = runSelfRelationWrite(deps, { selfKey: KEY, now: T0 });
    expect(result.reason).toBe('ok');
    expect(result.memory).toMatchObject({
      source: 'relation',
      kind: 'experience',
      importance: 0.7,
      subjectKey: 'relation:milestone:day_1',
    });
    expect(result.memory!.content).toContain('第一天');

    const events = listSelfEvents(deps, { selfKey: KEY });
    expect(events[0]).toMatchObject({ action: 'memory.relation', actor: 'self' });
  });

  it('每日上限：同一天达到 5 次后返回 daily-limit', () => {
    achieve('day_1');
    const repo = createSelfRepository(db);
    for (let index = 0; index < SELF_RELATION_DAILY_MAX; index += 1) {
      repo.memories.add({
        selfKey: KEY,
        kind: 'experience',
        content: `关系记忆 ${index}`,
        importance: 0.7,
        confidence: 0.85,
        source: 'relation',
        subjectKey: `relation:seed:${index}`,
        occurredAt: T0.toISOString(),
      });
    }
    expect(runSelfRelationWrite(deps, { selfKey: KEY, now: T0 }).reason).toBe('daily-limit');
  });

  it('每日上限按本地日界统计：东八区凌晨不把前一天关系记忆算入今天', () => {
    const previousTz = process.env.TZ;
    process.env.TZ = 'Asia/Shanghai';
    try {
      const yesterdayEvening = new Date(2026, 10, 28, 20, 0, 0).toISOString();
      const todayEarly = new Date(2026, 10, 29, 1, 0, 0);
      achieve('day_1', yesterdayEvening);
      const repo = createSelfRepository(db);
      for (let index = 0; index < SELF_RELATION_DAILY_MAX; index += 1) {
        repo.memories.add({
          selfKey: KEY,
          kind: 'experience',
          content: `昨日关系记忆 ${index}`,
          importance: 0.7,
          confidence: 0.85,
          source: 'relation',
          subjectKey: `relation:seed:${index}`,
          occurredAt: yesterdayEvening,
        });
      }
      expect(runSelfRelationWrite(deps, { selfKey: KEY, now: todayEarly }).reason).toBe('ok');
    } finally {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    }
  });

  it('跨天不重复同一里程碑（subjectKey 永久去重）', () => {
    achieve('day_1');
    expect(runSelfRelationWrite(deps, { selfKey: KEY, now: T0 }).reason).toBe('ok');
    const next = runSelfRelationWrite(deps, { selfKey: KEY, now: T1 });
    expect(next.reason).toBe('duplicate');
    expect(createSelfRepository(db).memories.list(KEY, { limit: 10 })).toHaveLength(1);
  });

  it('v5.12 多助手的同一里程碑只写一条关系记忆', () => {
    achieve('day_1');
    const other = createAssistantRepository(db).create({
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
    createRelationshipMilestoneRepository(db).achieve({
      selfKey: KEY,
      assistantId: other.id,
      milestoneKey: 'day_1',
      achievedAt: T1.toISOString(),
    });
    expect(runSelfRelationWrite(deps, { selfKey: KEY, now: T0 }).reason).toBe('ok');
    expect(runSelfRelationWrite(deps, { selfKey: KEY, now: T1 }).reason).toBe('duplicate');
  });

  it('无里程碑时回退到正向情绪事件；低强度与负面事件跳过', () => {
    const emotions = createEmotionEventRepository(db);
    emotions.add(KEY, assistantId, {
      id: 'e-low',
      type: 'praise',
      source: 'default',
      intensity: 0.3,
      timestampMs: Date.parse('2026-11-28T09:00:00.000Z'),
    });
    emotions.add(KEY, assistantId, {
      id: 'e-bad',
      type: 'belittle',
      source: 'default',
      intensity: 0.9,
      timestampMs: Date.parse('2026-11-28T09:10:00.000Z'),
    });
    expect(runSelfRelationWrite(deps, { selfKey: KEY, now: T0 }).reason).toBe('no-source');

    emotions.add(KEY, assistantId, {
      id: 'e-good',
      type: 'praise',
      source: 'default',
      intensity: 0.9,
      timestampMs: Date.parse('2026-11-28T09:20:00.000Z'),
    });
    const result = runSelfRelationWrite(deps, { selfKey: KEY, now: T0 });
    expect(result.reason).toBe('ok');
    expect(result.memory!.subjectKey).toBe('relation:event:e-good');
    expect(result.memory!.content).toContain('夸我');
  });

  it('关闭自我记忆或档案暂停时不写', () => {
    achieve('day_1');
    createSettingsService(deps).update({ selfMemoryEnabled: false });
    expect(runSelfRelationWrite(deps, { selfKey: KEY, now: T0 }).reason).toBe('disabled');

    createSettingsService(deps).update({ selfMemoryEnabled: true });
    createSelfRepository(db).profile.update(KEY, { status: 'paused' });
    expect(runSelfRelationWrite(deps, { selfKey: KEY, now: T0 }).reason).toBe('no-profile');
  });

  it('只读取事件，不改写情绪事件条数', () => {
    const emotions = createEmotionEventRepository(db);
    emotions.add(KEY, assistantId, {
      id: 'e1',
      type: 'comfort',
      source: 'default',
      intensity: 0.8,
      timestampMs: Date.parse(T0.toISOString()),
    });
    const before = emotions.listBySelf(KEY, 20).length;
    runSelfRelationWrite(deps, { selfKey: KEY, now: T0 });
    expect(emotions.listBySelf(KEY, 20).length).toBe(before);
  });
});
