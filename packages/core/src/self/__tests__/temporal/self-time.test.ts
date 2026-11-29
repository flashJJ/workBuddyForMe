import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createRelationshipMilestoneRepository,
  createSelfRepository,
  createDatabase,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { ensureSelfProfile } from '../../self-profile';
import { daysTogether, buildTimeLines, describeLastChat } from '../../temporal/self-time';
import { buildSelfDatePrompt } from '../../temporal/self-date';

const KEY = 'vrm:builtin:xuetuan';
const NOW = new Date(2026, 10, 28, 12, 0, 0);

describe('v5.10 时间感', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let assistantId: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    ensureSeedData(db);
    ensureSelfProfile(deps, { selfKey: KEY });
    assistantId = createAssistantRepository(db).list()[0]!.id;
  });

  it('相处天数：关系 day_1 优先，起点当天算第 1 天', () => {
    createRelationshipMilestoneRepository(db).achieve({
      selfKey: KEY,
      assistantId,
      milestoneKey: 'day_1',
      achievedAt: new Date(2026, 10, 1, 9).toISOString(),
    });
    const lines = buildTimeLines(deps, { selfKey: KEY, now: NOW });
    expect(lines[0]).toContain('2026-11-28 星期六');
    expect(lines[0]).toContain('第 28 天');
    expect(daysTogether(new Date(2026, 10, 28, 23).toISOString(), NOW)).toBe(1);
  });

  it('无里程碑时回落档案创建日；上次聊天跨所有助手', () => {
    db.prepare(`UPDATE avatar_selves SET created_at = ? WHERE self_key = ?`).run(
      new Date(2026, 10, 20, 9).toISOString(),
      KEY,
    );
    const repo = createConversationRepository(db);
    const current = repo.create({ assistantId, title: '当前' });
    const other = repo.create({ assistantId, title: '上次' });
    repo.touch(current.id, new Date(2026, 10, 28, 10).toISOString());
    repo.touch(other.id, new Date(2026, 10, 26, 20).toISOString());

    db.prepare(
      `INSERT INTO assistants
         (id, name, system_prompt, temperature, top_p, max_tokens, model_id,
          knowledge_base_id, enabled_tools, retrieve_always, is_builtin, sort_order,
          created_at, updated_at)
       VALUES ('a-other', '另一个助手', '', 0.7, 1, NULL, NULL, NULL, '[]', 0, 0, 99,
               '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    ).run();
    const unrelated = repo.create({ assistantId: 'a-other', title: '其他助手' });
    repo.touch(unrelated.id, new Date(2026, 10, 27, 9).toISOString());

    const line = buildTimeLines(deps, {
      selfKey: KEY,
      now: NOW,
      conversationId: current.id,
    })[0];
    expect(line).toContain('第 9 天');
    // v5.12：其他助手的会话也计入「上次聊天」，取全局最近的那一条（昨天）
    expect(line).toContain('上次聊天在昨天');
    expect(describeLastChat(deps, undefined, NOW)).toBeNull();
  });

  it('临近纪念日：7 天内补一行，两行合计不超过 80 字', () => {
    createSelfRepository(db).dates.add({
      selfKey: KEY,
      kind: 'birthday',
      title: '她的生日',
      month: 12,
      day: 1,
      year: 2024,
      leadDays: 1,
    });
    const lines = buildTimeLines(deps, { selfKey: KEY, now: NOW });
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('12 月 1 日');
    expect(lines[1]).toContain('还有 3 天');
    expect(lines[1]).toContain('第 3 个');
    const total = lines.reduce((sum, line) => sum + line.replace(/^- /, '').length, 0);
    expect(total).toBeLessThanOrEqual(80);
  });

  it('纪念日提示词：当天与提前两种口径', () => {
    const repo = createSelfRepository(db);
    const date = repo.dates.add({
      selfKey: KEY,
      kind: 'custom',
      title: '一起看雪',
      month: 11,
      day: 28,
      leadDays: 1,
    });
    expect(buildSelfDatePrompt({ ...date, daysUntil: 0, ordinal: null, nextOn: '2026-11-28' }, NOW)).toContain(
      '今天是',
    );
    expect(
      buildSelfDatePrompt({ ...date, daysUntil: 3, ordinal: 2, nextOn: '2026-12-01' }, NOW),
    ).toContain('还有 3 天');
  });
});
