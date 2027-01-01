import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../secrets';
import { createAttachmentService } from '../../services/assistant/attachment-service';
import { assertAttachmentExportBudget } from '../portability/export/export-attachments';

/** v7.70 REL-06：附件导出前按 stat 体量做预算，超过即拒绝，不先读入内存。 */
describe('备份导出附件前置预算（REL-06）', () => {
  let root: string;
  let db: DatabaseInstance | null = null;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-export-preflight-'));
    setDataRootForTest(root);
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db?.close();
    resetDataRootForTest();
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('附件总大小超过预算时前置抛错，预算内放行', () => {
    const cipher = createWebCipher();
    const attachments = createAttachmentService({ db: db!, cipher } as never);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    attachments.save({
      filename: 'a.png',
      mimeType: 'image/png',
      buffer: Buffer.concat([png, Buffer.alloc(4096, 0)]),
    });

    expect(() => assertAttachmentExportBudget(db!, root, undefined, 1024)).toThrow(/超过单次导出安全预算/);
    expect(() => assertAttachmentExportBudget(db!, root, undefined, 5000)).not.toThrow();
  });
});
