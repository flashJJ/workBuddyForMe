import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMessageRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { exportBackup } from '../../export/export';
import { restoreBackup } from '../restore';
import { createWebCipher } from '../../../secrets/cipher';
import { ensureSeedData } from '../../../services/base/seed';
import { seedConversation } from '../restore.helpers';

/**
 * v5.17：恢复消息时 messages_fts 触发器必须同步重建索引，
 * 否则恢复后的旧对话无法被 v5.14 的跨会话检索命中。
 */
describe('备份恢复 · 消息 FTS 索引', () => {
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-restore-fts-'));
    setDataRootForTest(tempRoot);
    srcDb = createDatabase(':memory:');
    dstDb = createDatabase(':memory:');
  });

  afterEach(() => {
    srcDb.close();
    dstDb.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('恢复的旧消息可被 messages_fts 检索', async () => {
    ensureSeedData(srcDb);
    const conv = seedConversation(srcDb, '部署讨论');
    createMessageRepository(srcDb).add({
      conversationId: conv.id,
      role: 'assistant',
      content: '部署失败后先回滚到上一个版本，再仔细看构建日志。',
      status: 'completed',
    });

    const { archive } = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['conversations'] },
    );
    const result = await restoreBackup(
      { db: dstDb, cipher: createWebCipher() },
      archive,
    );
    expect(result.imported.messages).toBe(1);

    const rows = dstDb
      .prepare(
        `SELECT m.id AS id
           FROM messages_fts
           JOIN messages m ON m.rowid = messages_fts.rowid
          WHERE messages_fts MATCH ?`,
      )
      .all('"部署失败"') as Array<{ id: string }>;
    expect(rows).toHaveLength(1);
  });
});
