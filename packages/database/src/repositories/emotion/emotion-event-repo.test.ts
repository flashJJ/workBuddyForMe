import { describe, expect, it } from 'vitest';
import { createDatabase } from '../../client';
import { createEmotionEventRepository } from './emotion-event-repo';

const NOW = '2026-10-12T08:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const SELF = 'vrm:builtin:xuetuan';

function seedAssistant(db: ReturnType<typeof createDatabase>, id = 'a1'): void {
  db.prepare(
    `INSERT INTO assistants(id,name,created_at,updated_at) VALUES(?, '助手', 't', 't')`,
  ).run(id);
}

describe('createEmotionEventRepository（v5.13 selfKey 归属）', () => {
  it('写入/按形象倒序读取，assistant_id 只作来源', () => {
    const db = createDatabase();
    seedAssistant(db);
    const repo = createEmotionEventRepository(db);

    repo.add(SELF, 'a1', {
      id: 'e1',
      type: 'praise',
      source: 'model',
      emotion: 'joy',
      intensity: 0.7,
      timestampMs: NOW_MS,
    });
    repo.add(SELF, 'a1', { id: 'e2', type: 'chat', source: 'rule', timestampMs: NOW_MS + 1000 });
    repo.add(SELF, 'a1', {
      id: 'e3',
      type: 'belittle',
      source: 'default',
      emotion: 'anger',
      intensity: 0.5,
      timestampMs: NOW_MS + 2000,
    });

    const list = repo.listBySelf(SELF, 10);
    expect(list.map((e) => e.id)).toEqual(['e3', 'e2', 'e1']);
    expect(list[0]!).toMatchObject({
      selfKey: SELF,
      assistantId: 'a1',
      type: 'belittle',
      source: 'default',
      emotion: 'anger',
      intensity: 0.5,
    });
    expect(list[1]!.emotion).toBeNull();
    expect(list[1]!.intensity).toBeNull();
    expect(list[0]!.createdAt).toBe(new Date(NOW_MS + 2000).toISOString());
    db.close();
  });

  it('助手或消息不存在时写入被外键拒绝；按形象删除返回变更行数', () => {
    const db = createDatabase();
    seedAssistant(db);
    const repo = createEmotionEventRepository(db);
    expect(() =>
      repo.add(SELF, 'ghost', { id: 'bad-assistant', type: 'chat', source: 'model', timestampMs: 1000 }),
    ).toThrow(/FOREIGN KEY/);
    expect(() =>
      repo.add(SELF, 'a1', {
        id: 'bad-message',
        type: 'chat',
        source: 'model',
        messageId: 'missing',
        timestampMs: 1000,
      }),
    ).toThrow(/FOREIGN KEY/);

    repo.add(SELF, 'a1', { id: 'e1', type: 'chat', source: 'model', timestampMs: 1000 });
    expect(repo.deleteBySelf(SELF)).toBe(1);
    expect(repo.listBySelf(SELF)).toHaveLength(0);
    db.close();
  });

  it('restoreOne 幂等（INSERT OR IGNORE，不覆盖已存在事件）', () => {
    const db = createDatabase();
    seedAssistant(db);
    const repo = createEmotionEventRepository(db);
    repo.restoreOne(SELF, 'a1', {
      id: 'r1',
      type: 'praise',
      source: 'event',
      emotion: 'joy',
      intensity: 0.3,
      messageId: null,
      createdAt: NOW,
    });
    repo.restoreOne(SELF, 'a1', {
      id: 'r1',
      type: 'praise',
      source: 'event',
      emotion: 'joy',
      intensity: 0.9,
      messageId: null,
      createdAt: NOW,
    });
    const list = repo.listBySelf(SELF);
    expect(list).toHaveLength(1);
    expect(list[0]!.intensity).toBe(0.3);
    db.close();
  });

  it('助手删除时事件保留，仅来源 assistantId 置空', () => {
    const db = createDatabase();
    seedAssistant(db);
    const repo = createEmotionEventRepository(db);
    repo.add(SELF, 'a1', { id: 'e1', type: 'chat', source: 'model', timestampMs: 1000 });
    db.prepare(`DELETE FROM assistants WHERE id='a1'`).run();

    const list = repo.listBySelf(SELF);
    expect(list).toHaveLength(1);
    expect(list[0]!.assistantId).toBeNull();
    expect(repo.listAll()).toHaveLength(1);
    db.close();
  });
});
