import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { getDataDir, resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { buildSampleSkillPack } from '@wbfm/core/capabilities';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as installCapability } from './install/route';
import { POST as previewCapability } from './preview/route';
import { POST as upgradeCapability } from './[id]/upgrade/route';
import { GET as healthCapabilities } from './health/route';
import { POST as cleanupCapabilities } from './health/cleanup/route';

describe('v2.10 能力包 API：签名/升级/健康', () => {
  let db: DatabaseInstance;

  function bumpVersion(zip: Uint8Array, version: string): Uint8Array {
    const files = unzipSync(zip);
    const manifest = JSON.parse(strFromU8(files['wbfm-capability.json']!)) as Record<string, unknown>;
    files['wbfm-capability.json'] = strToU8(JSON.stringify({ ...manifest, version }, null, 2));
    return zipSync(files);
  }

  function zipForm(zip: Uint8Array, extra: Record<string, string> = {}) {
    const form = new FormData();
    form.append('file', new File([zip as unknown as BlobPart], 'demo.zip', { type: 'application/zip' }));
    for (const [key, value] of Object.entries(extra)) form.append(key, value);
    return form;
  }

  async function previewFingerprint(zip: Uint8Array): Promise<string> {
    const preview = await previewCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: zipForm(zip) }),
    );
    expect(preview.status).toBe(200);
    return (await preview.json()).data.fingerprint as string;
  }

  async function installConfirmed(zip: Uint8Array) {
    const fingerprint = await previewFingerprint(zip);
    return installCapability(
      new Request('http://127.0.0.1/x', {
        method: 'POST',
        body: zipForm(zip, { confirm: 'true', fingerprint }),
      }),
    );
  }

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
    const zip = buildSampleSkillPack();
    const fingerprint = await previewFingerprint(zip);
    const installed = await installConfirmed(zip);
    expect(installed.status).toBe(201);
    const installedCap = (await installed.json()).data;
    expect(installedCap.signatureStatus).toBe('none');
    expect(installedCap.status).toBe('disabled');

    const services = __buildContainerForTest(db, createWebCipher());
    services.settings.update({ capabilitySignaturePolicy: 'require' });

    const rejected = await installCapability(
      new Request('http://127.0.0.1/x', {
        method: 'POST',
        body: zipForm(zip, { confirm: 'true', fingerprint }),
      }),
    );
    expect(rejected.status).toBe(422);
  });

  it('升级路由：缺文件 422；同版本 422；未安装 404', async () => {
    const noFile = await upgradeCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: new FormData() }),
      { params: Promise.resolve({ id: 'com.example.sample.workflow' }) },
    );
    expect(noFile.status).toBe(422);

    const installed = await installConfirmed(buildSampleSkillPack());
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
    await installConfirmed(buildSampleSkillPack());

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

  it('SEC-02：升级预览与显式确认；缺指纹 422，带预览指纹成功', async () => {
    const v1 = buildSampleSkillPack();
    const installed = await installConfirmed(v1);
    expect(installed.status).toBe(201);
    const id = (await installed.json()).data.id as string;
    const v2 = bumpVersion(v1, '2.0.0');

    const noConfirm = await upgradeCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: zipForm(v2) }),
      { params: Promise.resolve({ id }) },
    );
    expect(noConfirm.status).toBe(422);

    const previewRes = await previewCapability(
      new Request('http://127.0.0.1/x', {
        method: 'POST',
        body: zipForm(v2, { upgradeId: id }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()).data as {
      fingerprint: string;
      requiresConfirmation: boolean;
    };
    expect(preview.requiresConfirmation).toBe(true);

    const ok = await upgradeCapability(
      new Request('http://127.0.0.1/x', {
        method: 'POST',
        body: zipForm(v2, { confirm: 'true', fingerprint: preview.fingerprint }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(ok.status).toBe(200);
    const result = (await ok.json()).data;
    expect(result.capability.version).toBe('2.0.0');
    expect(result.capability.status).toBe('disabled');
  });
});
