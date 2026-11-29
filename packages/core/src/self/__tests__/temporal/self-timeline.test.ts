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
import { ensureSelfProfile } from '../../self-profile';
import { buildSelfTimeline } from '../../temporal/self-timeline';

const KEY = 'vrm:builtin:xuetuan';

describe('v5.10 时间线', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    ensureSeedData(db);
    ensureSelfProfile(deps, { selfKey: KEY });
    repo = createSelfRepository(db);
    db.prepare(`UPDATE avatar_selves SET created_at = ? WHERE self_key = ?`).run(
      '2026-10-01T00:00:00.000Z',
      KEY,
    );
  });

  it('合并四类来源、过滤低重要度记忆并按时间倒序', () => {
    const assistantId = createAssistantRepository(db).list()[0]!.id;
    createRelationshipMilestoneRepository(db).achieve({
      selfKey: KEY,
      assistantId,
      milestoneKey: 'day_30',
      achievedAt: '2026-10-31T00:00:00.000Z',
    });
    const date = repo.dates.add({
      selfKey: KEY,
      kind: 'birthday',
      title: '她的生日',
      month: 12,
      day: 1,
    });
    db.prepare(`UPDATE avatar_self_dates SET created_at = ? WHERE id = ?`).run(
      '2026-11-20T00:00:00.000Z',
      Number(date.id),
    );
    const important = repo.memories.add({
      selfKey: KEY,
      kind: 'experience',
      content: '我陪他把报错追到深夜。',
      importance: 0.8,
      occurredAt: '2026-11-10T00:00:00.000Z',
    });
    repo.memories.add({
      selfKey: KEY,
      kind: 'feeling',
      content: '今天有点困。',
      importance: 0.3,
      occurredAt: '2026-11-25T00:00:00.000Z',
    });

    const page = buildSelfTimeline(deps, { selfKey: KEY });
    expect(page.total).toBe(4);
    expect(page.entries.map((entry) => entry.kind)).toEqual([
      'date',
      'memory',
      'milestone',
      'profile',
    ]);
    expect(page.entries[0]!.title).toBe('记下了「她的生日」');
    expect(page.entries[1]!.refId).toBe(important.id);
    expect(page.entries.some((entry) => entry.title.includes('有点困'))).toBe(false);
    expect(page.nextOffset).toBeNull();
  });

  it('v5.12 多助手的同一里程碑只出现一次，取最早达成时间', () => {
    const assistants = createAssistantRepository(db);
    const firstId = assistants.list()[0]!.id;
    const second = assistants.create({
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
    const milestones = createRelationshipMilestoneRepository(db);
    milestones.achieve({
      selfKey: KEY,
      assistantId: firstId,
      milestoneKey: 'day_1',
      achievedAt: '2026-10-01T00:00:00.000Z',
    });
    milestones.achieve({
      selfKey: KEY,
      assistantId: second.id,
      milestoneKey: 'day_1',
      achievedAt: '2026-10-05T00:00:00.000Z',
    });

    const page = buildSelfTimeline(deps, { selfKey: KEY });
    const rows = page.entries.filter((entry) => entry.kind === 'milestone');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.at).toBe('2026-10-01T00:00:00.000Z');
  });

  it('分页：limit/offset 与 nextOffset', () => {
    for (let i = 0; i < 3; i += 1) {
      repo.dates.add({
        selfKey: KEY,
        kind: 'custom',
        title: `日子 ${i}`,
        month: 1 + i,
        day: 1,
      });
    }
    const first = buildSelfTimeline(deps, { selfKey: KEY, limit: 2, offset: 0 });
    expect(first.entries).toHaveLength(2);
    expect(first.nextOffset).toBe(2);
    const second = buildSelfTimeline(deps, { selfKey: KEY, limit: 2, offset: first.nextOffset! });
    expect(second.entries).toHaveLength(2);
    expect(second.nextOffset).toBeNull();
  });

  it('无档案时返回空页', () => {
    const empty = buildSelfTimeline(deps, { selfKey: 'missing-self' });
    expect(empty).toEqual({ entries: [], total: 0, nextOffset: null });
  });
});
