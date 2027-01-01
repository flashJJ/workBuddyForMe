import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAttachmentRepository,
  createDatabase,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { exportBackup, packTarGz } from '@wbfm/core/backup';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as restoreRoute } from './route';

const PASSWORD = 'correct-horse-8';
const ATTACHMENT_BYTES = Buffer.from('REL-06 route streaming attachment \0\r\n');

function uploadRequest(archive: Buffer, options: { tracks?: string[]; password?: string } = {}): Request {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(archive)], 'backup.tar.gz'));
  if (options.tracks) form.append('tracks', JSON.stringify(options.tracks));
  if (options.password) form.append('password', options.password);
  return new Request('http://x/api/backup/restore', { method: 'POST', body: form });
}

function tempArtifacts(): Set<string> {
  // 组合入口已不再调用 precheckBackupFromFile（其 wbfm-precheck-* 临时目录由 precheck 路由测试
  // 并行创建，不能算作本路由泄漏）；这里只核对上传临时文件前缀。
  return new Set(
    readdirSync(tmpdir()).filter(
      (name) =>
        name.startsWith('wbfm-restore-upload-') ||
        name.startsWith('wbfm-upload-'),
    ),
  );
}

describe('POST /api/backup/restore（REL-06 流式上传 + staging）', () => {
  let root: string;
  let srcRoot: string;
  let dstRoot: string;
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;

  async function makeArchive(password?: string): Promise<Buffer> {
    setDataRootForTest(srcRoot);
    const cipher = createWebCipher();
    const att = createAttachmentRepository(srcDb).create({
      filename: 'blob.bin',
      mimeType: 'application/octet-stream',
      byteSize: ATTACHMENT_BYTES.length,
      contentHash: createHash('sha256').update(ATTACHMENT_BYTES).digest('hex'),
    });
    mkdirSync(join(srcRoot, 'attachments'), { recursive: true });
    writeFileSync(join(srcRoot, 'attachments', att.storage_path), ATTACHMENT_BYTES);
    const exported = await exportBackup(
      { db: srcDb, cipher } as never,
      { tracks: ['attachments'], ...(password ? { password } : {}) },
    );
    return exported.archive;
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-restore-route-'));
    srcRoot = join(root, 'src');
    dstRoot = join(root, 'dst');
    mkdirSync(srcRoot, { recursive: true });
    mkdirSync(dstRoot, { recursive: true });
    srcDb = createDatabase(':memory:');
    dstDb = createDatabase(':memory:');
    setDataRootForTest(dstRoot);
    __setContainerForTest(__buildContainerForTest(dstDb, createWebCipher()));
  });

  afterEach(() => {
    __setContainerForTest(null);
    srcDb.close();
    dstDb.close();
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  it('明文归档：multipart 上传落临时文件，恢复附件且清理上传/暂存目录', async () => {
    const archive = await makeArchive();
    setDataRootForTest(dstRoot);
    const before = tempArtifacts();

    const response = await restoreRoute(uploadRequest(archive, { tracks: ['attachments'] }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      success: boolean;
      data: {
        precheck: { compatible: boolean; tracks: { attachments: number } };
        result: { imported: { attachments: number }; verification: { missingAttachments: string[] } };
      };
    };
    expect(payload.success).toBe(true);
    expect(payload.data.precheck.compatible).toBe(true);
    expect(payload.data.precheck.tracks.attachments).toBe(1);
    expect(payload.data.result.imported.attachments).toBe(1);
    expect(payload.data.result.verification.missingAttachments).toEqual([]);
    const rows = createAttachmentRepository(dstDb).list();
    expect(rows).toHaveLength(1);
    expect(readFileSync(join(dstRoot, 'attachments', rows[0]!.storage_path)).equals(ATTACHMENT_BYTES)).toBe(true);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
    expect([...tempArtifacts()].filter((name) => !before.has(name))).toEqual([]);
  });

  it('加密归档：错误密码 422 且不写附件；正确密码恢复并清理', async () => {
    const archive = await makeArchive(PASSWORD);
    setDataRootForTest(dstRoot);

    const wrong = await restoreRoute(
      uploadRequest(archive, { tracks: ['attachments'], password: 'wrong-pass-88' }),
    );
    expect(wrong.status).toBe(422);
    const wrongBody = (await wrong.json()) as { error: { code: string } };
    expect(wrongBody.error.code).toBe('BACKUP_PASSWORD_INVALID');
    expect(createAttachmentRepository(dstDb).list()).toHaveLength(0);
    // 容器装配会创建空的 attachments 目录；错误密码不得留下任何附件文件
    expect(readdirSync(join(dstRoot, 'attachments'))).toEqual([]);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);

    const before = tempArtifacts();
    const ok = await restoreRoute(
      uploadRequest(archive, { tracks: ['attachments'], password: PASSWORD }),
    );
    expect(ok.status).toBe(200);
    const rows = createAttachmentRepository(dstDb).list();
    expect(rows).toHaveLength(1);
    expect(readFileSync(join(dstRoot, 'attachments', rows[0]!.storage_path)).equals(ATTACHMENT_BYTES)).toBe(true);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
    expect([...tempArtifacts()].filter((name) => !before.has(name))).toEqual([]);
  });

  it('版本不兼容：422 VALIDATION_ERROR 且携带 precheck 诊断，不写库并清理', async () => {
    const { manifest } = await exportBackup(
      { db: srcDb, cipher: createWebCipher() } as never,
      { tracks: ['settings'] },
    );
    const archive = await packTarGz({}, [], {
      ...manifest,
      backupSchemaVersion: manifest.backupSchemaVersion + 1,
    });
    setDataRootForTest(dstRoot);
    const before = tempArtifacts();

    const response = await restoreRoute(uploadRequest(archive, { tracks: ['attachments'] }));
    expect(response.status).toBe(422);
    const payload = (await response.json()) as {
      error: {
        code: string;
        message: string;
        details?: { precheck?: { compatible?: boolean } };
      };
    };
    expect(payload.error.code).toBe('VALIDATION_ERROR');
    expect(payload.error.message).toContain('备份版本不兼容');
    expect(payload.error.details?.precheck?.compatible).toBe(false);
    expect(createAttachmentRepository(dstDb).list()).toHaveLength(0);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
    expect([...tempArtifacts()].filter((name) => !before.has(name))).toEqual([]);
  });
});
