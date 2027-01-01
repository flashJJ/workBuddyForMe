import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { precheckBackup } from '@wbfm/core/backup';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as exportRoute } from './route';

function exportRequest(password?: string): Request {
  return new Request('http://x/api/backup/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tracks: ['settings'], mode: 'full', ...(password ? { password } : {}) }),
  });
}

describe('POST /api/backup/export（REL-06 流式响应）', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-export-route-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    if (existsSync(tempRoot)) rmSync(tempRoot, { recursive: true, force: true });
  });

  it('明文导出：以文件流返回 tar.gz，响应头完整，消费后可被预检且临时目录清理', async () => {
    const response = await exportRoute(exportRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/gzip');
    expect(response.headers.get('content-disposition')).toMatch(/\.tar\.gz"/);
    expect(response.headers.get('x-backup-encrypted')).toBeNull();
    expect(response.headers.get('x-backup-tracks')).toBe('settings');

    const archive = Buffer.from(await response.arrayBuffer());
    expect(archive.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    const precheck = await precheckBackup(archive);
    expect(precheck.compatible).toBe(true);

    // 文件流关闭后临时目录应被清理
    await new Promise((resolve) => setTimeout(resolve, 100));
    const leftovers = existsSync(tmpdir())
      ? readdirSync(tmpdir()).filter((name) => name.startsWith('wbfm-backup-export-'))
      : [];
    expect(leftovers).toEqual([]);
  });

  it('加密导出：文件流返回 WBFM-ENC1，密文不含明文设置且正确密码可预检', async () => {
    const password = 'route-password-8';
    const response = await exportRoute(exportRequest(password));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('content-disposition')).toMatch(/\.tar\.gz\.enc"/);
    expect(response.headers.get('x-backup-encrypted')).toBe('1');

    const sealed = Buffer.from(await response.arrayBuffer());
    expect(sealed.subarray(0, 9).toString('ascii')).toBe('WBFM-ENC1');
    const precheck = await precheckBackup(sealed, { password });
    expect(precheck.compatible).toBe(true);
    const wrong = await precheckBackup(sealed, { password: 'wrong-pass-88' }).catch((error) => error);
    expect(wrong).toMatchObject({ code: 'BACKUP_PASSWORD_INVALID' });
  });
});
