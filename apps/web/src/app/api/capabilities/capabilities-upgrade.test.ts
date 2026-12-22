import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { getDataDir, resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { buildSampleSkillPack } from '@wbfm/core/capabilities';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as installCapability } from './install/route';
import { POST as upgradeCapability } from './[id]/upgrade/route';
import { GET as healthCapabilities } from './health/route';
import { POST as cleanupCapabilities } from './health/cleanup/route';

describe('v2.10 能力包 API：签名/升级/健康', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-cap-')));
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('签名徽章与策略：默认 warn 未签名可装，切 require 后拒绝', async () => {
    const form = new FormData();
    form.append(
      'file',
      new File([buildSampleSkillPack() as unknown as BlobPart], 'demo.zip', {
        type: 'application/zip',
      }),
    );
    const installed = await installCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: form }),
    );
    expect(installed.status).toBe(201);
    expect((await installed.json()).data.signatureStatus).toBe('none');

    const services = __buildContainerForTest(db, createWebCipher());
    services.settings.update({ capabilitySignaturePolicy: 'require' });

    const rejectedForm = new FormData();
    rejectedForm.append(
      'file',
      new File([buildSampleSkillPack() as unknown as BlobPart], 'demo.zip', {
        type: 'application/zip',
      }),
    );
    const rejected = await installCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: rejectedForm }),
    );
    expect(rejected.status).toBe(422);
  });

  it('升级路由：缺文件 422；同版本 422；未安装 404', async () => {
    const noFile = await upgradeCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: new FormData() }),
      { params: Promise.resolve({ id: 'com.example.sample.workflow' }) },
    );
    expect(noFile.status).toBe(422);

    const form = new FormData();
    form.append(
      'file',
      new File([buildSampleSkillPack() as unknown as BlobPart], 'demo.zip', {
        type: 'application/zip',
      }),
    );
    const installed = await installCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: form }),
    );
    const capability = (await installed.json()).data;

    const sameVersion = new FormData();
    sameVersion.append(
      'file',
      new File([buildSampleSkillPack() as unknown as BlobPart], 'demo.zip', {
        type: 'application/zip',
      }),
    );
    const same = await upgradeCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: sameVersion }),
      { params: Promise.resolve({ id: capability.id }) },
    );
    expect(same.status).toBe(422);

    const missingForm = new FormData();
    missingForm.append(
      'file',
      new File([buildSampleSkillPack() as unknown as BlobPart], 'demo.zip', {
        type: 'application/zip',
      }),
    );
    const missing = await upgradeCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: missingForm }),
      { params: Promise.resolve({ id: 'com.example.not-installed' }) },
    );
    expect(missing.status).toBe(404);
  });

  it('健康路由：报告六类包状态并清理无主目录', async () => {
    const form = new FormData();
    form.append(
      'file',
      new File([buildSampleSkillPack() as unknown as BlobPart], 'demo.zip', {
        type: 'application/zip',
      }),
    );
    await installCapability(new Request('http://127.0.0.1/x', { method: 'POST', body: form }));

    const health = await healthCapabilities(new Request('http://127.0.0.1/x'));
    expect(health.status).toBe(200);
    const report = (await health.json()).data;
    expect(report.packs).toHaveLength(1);
    expect(report.packs[0].status).toBe('ok');
    expect(report.orphans).toEqual([]);

    mkdirSync(join(getDataDir('capabilities'), 'ghost'), { recursive: true });
    const withOrphan = (await (await healthCapabilities(new Request('http://127.0.0.1/x'))).json())
      .data;
    expect(withOrphan.orphans).toEqual(['ghost']);

    const cleanup = await cleanupCapabilities(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
    );
    expect(cleanup.status).toBe(200);
    expect((await cleanup.json()).data.removed).toEqual(['ghost']);
  });
});
