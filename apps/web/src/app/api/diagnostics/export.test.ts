import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as exportDiagnostics } from './export/route';

describe('GET /api/diagnostics/export（v2.14）', () => {
  let db: DatabaseInstance;
  let container: ReturnType<typeof __buildContainerForTest>;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-diagnostics-')));
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('返回 ZIP 下载头与可解析的 ZIP 字节', async () => {
    const response = await exportDiagnostics(new Request('http://x'));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('content-disposition')).toMatch(
      /attachment; filename="wbfm-diagnostics-.*\.zip"/,
    );

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(0);
    // ZIP local file header signature
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });

  it('启动容器端口清单完整：25 个 ServiceDeps 端口全部装配（2 必需 / 23 可选）', () => {
    expect(container.servicePorts.declared).toBe(25);
    expect(container.servicePorts.required).toBe(2);
    expect(container.servicePorts.optional).toBe(23);
    expect(container.servicePorts.wired).toBe(25);
    expect(container.servicePorts.missingRequired).toEqual([]);
    expect(container.servicePorts.missingOptional).toEqual([]);
  });
});
