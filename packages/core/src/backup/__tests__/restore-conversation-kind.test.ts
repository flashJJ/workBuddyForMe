import { describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  type DatabaseInstance,
} from '@wbfm/database';
import { ensureSeedData } from '../../services/base/seed';
import { serializeConversationsTrack } from '../portability/export/export-conversations';
import { restoreConversations } from '../restore/restore-ops';

/** v6.3 M5：备份恢复必须保留会话 kind，旧归档缺省 work */

function seededDb(): { db: DatabaseInstance; assistantId: string } {
  const db = createDatabase(':memory:');
  ensureSeedData(db);
  const assistantId = createAssistantRepository(db).list()[0]!.id;
  return { db, assistantId };
}

function entryOf(
  assistantId: string,
  kind?: 'work' | 'pet',
): Record<string, unknown> {
  return {
    conversation: {
      id: `conv-${kind ?? 'legacy'}`,
      assistantId,
      title: '和她说',
      ...(kind ? { kind } : {}),
      createdAt: '2026-12-02T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    },
    messages: [],
  };
}

describe('v6.3 M5：备份恢复会话 kind', () => {
  it('kind=pet 的归档恢复后仍是 pet', () => {
    const { db, assistantId } = seededDb();
    const result = restoreConversations(
      db,
      Buffer.from(JSON.stringify([entryOf(assistantId, 'pet')])),
    );
    expect(result.convs.imported).toBe(1);
    const row = db.prepare(`SELECT kind FROM conversations WHERE id = ?`).get('conv-pet') as {
      kind: string;
    };
    expect(row.kind).toBe('pet');
  });

  it('旧归档缺 kind 时回落 work', () => {
    const { db, assistantId } = seededDb();
    restoreConversations(db, Buffer.from(JSON.stringify([entryOf(assistantId)])));
    const row = db.prepare(`SELECT kind FROM conversations WHERE id = ?`).get('conv-legacy') as {
      kind: string;
    };
    expect(row.kind).toBe('work');
  });

  it('导出序列化带 kind，可与恢复端闭环', () => {
    const { db, assistantId } = seededDb();
    const conversation = createConversationRepository(db).create({
      assistantId,
      title: '和她说',
      kind: 'pet',
    });
    const payload = serializeConversationsTrack(db, () => null);
    const entries = JSON.parse(payload.json) as Array<{
      conversation: { id: string; kind?: string };
    }>;
    const exported = entries.find((item) => item.conversation.id === conversation.id);
    expect(exported?.conversation.kind).toBe('pet');
  });
});
