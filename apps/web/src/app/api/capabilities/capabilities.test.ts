import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createInstalledEventScriptRepository,
  createReportWidgetRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { buildSampleSkillPack } from '@wbfm/core/capabilities';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as listCapabilities } from './route';
import { POST as installCapability } from './install/route';
import { POST as previewCapability } from './preview/route';
import { POST as enableCapability } from './[id]/enable/route';
import { POST as disableCapability } from './[id]/disable/route';
import { DELETE as uninstallCapability } from './[id]/route';
import { GET as sampleCapability } from './sample/route';

describe('v2.10 能力包 API', () => {
  let db: DatabaseInstance;

  function zipForm(zip: Uint8Array, name = 'demo.zip', extra: Record<string, string> = {}) {
    const form = new FormData();
    form.append('file', new File([zip as unknown as BlobPart], name, { type: 'application/zip' }));
    for (const [key, value] of Object.entries(extra)) form.append(key, value);
    return form;
  }

  async function previewZip(zip: Uint8Array) {
    const res = await previewCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: zipForm(zip) }),
    );
    expect(res.status).toBe(200);
    return (await res.json()).data as {
      fingerprint: string;
      requiresConfirmation: boolean;
      payloadFiles: string[];
    };
  }

  async function installConfirmedZip(zip: Uint8Array, name = 'demo.zip') {
    const preview = await previewZip(zip);
    return installCapability(
      new Request('http://127.0.0.1/x', {
        method: 'POST',
        body: zipForm(zip, name, { confirm: 'true', fingerprint: preview.fingerprint }),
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

  it('示例包：下载 → 预览确认安装（默认停用）→ 启用 → 停用 → 卸载', async () => {
    const sample = await sampleCapability(new Request('http://127.0.0.1/x'));
    expect(sample.headers.get('content-type')).toBe('application/zip');

    const installed = await installConfirmedZip(buildSampleSkillPack());
    expect(installed.status).toBe(201);
    const capability = (await installed.json()).data;
    expect(capability.status).toBe('disabled');
    expect(capability.effectRef).toBeNull();

    const services = __buildContainerForTest(db, createWebCipher());
    expect(services.skills.list().some((item) => item.name === 'capability-demo')).toBe(false);

    const enabled = await enableCapability(new Request('http://127.0.0.1/x', { method: 'POST' }), {
      params: Promise.resolve({ id: capability.id }),
    });
    const enabledCap = (await enabled.json()).data;
    expect(enabledCap.status).toBe('enabled');
    expect(enabledCap.effectRef).toBe('capability-demo');
    expect(services.skills.list().some((item) => item.name === 'capability-demo')).toBe(true);

    const disabled = await disableCapability(new Request('http://127.0.0.1/x', { method: 'POST' }), {
      params: Promise.resolve({ id: capability.id }),
    });
    expect((await disabled.json()).data.status).toBe('disabled');
    expect(services.skills.list().some((item) => item.name === 'capability-demo')).toBe(false);

    const reenabled = await enableCapability(new Request('http://127.0.0.1/x', { method: 'POST' }), {
      params: Promise.resolve({ id: capability.id }),
    });
    expect((await reenabled.json()).data.status).toBe('enabled');

    const removed = await uninstallCapability(new Request('http://127.0.0.1/x', { method: 'DELETE' }), {
      params: Promise.resolve({ id: capability.id }),
    });
    expect((await removed.json()).data.deleted).toBe(true);

    const list = await listCapabilities(new Request('http://127.0.0.1/x'));
    expect((await list.json()).data).toEqual([]);
  });

  it('安装缺失：非 ZIP / 缺 file 返回 422', async () => {
    const bad = await installCapability(
      new Request('http://127.0.0.1/x', {
        method: 'POST',
        body: new FormData(),
      }),
    );
    expect(bad.status).toBe(422);

    const notZip = new FormData();
    notZip.append('file', new File(['hello'], 'x.zip', { type: 'application/zip' }));
    const badZip = await installCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: notZip }),
    );
    expect(badZip.status).toBe(422);
  });

  it('示例包按 kind：workflow 发布、pet-action 进动作池、非法 kind 422', async () => {
    const invalid = await sampleCapability(new Request('http://127.0.0.1/x?kind=nope'));
    expect(invalid.status).toBe(422);

    const workflowSample = await sampleCapability(
      new Request('http://127.0.0.1/x?kind=workflow'),
    );
    const workflowZip = new Uint8Array(await workflowSample.arrayBuffer());
    const installedWorkflow = await installConfirmedZip(workflowZip, 'workflow.zip');
    expect(installedWorkflow.status).toBe(201);
    const workflowCap = (await installedWorkflow.json()).data;
    expect(workflowCap.status).toBe('disabled');
    expect(workflowCap.effectRef).toBeNull();
    const workflowEnabled = await enableCapability(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
      { params: Promise.resolve({ id: workflowCap.id }) },
    );
    const enabledWorkflow = (await workflowEnabled.json()).data;
    const services = __buildContainerForTest(db, createWebCipher());
    expect(
      services.workflows.listWorkflows().some((item) => item.id === enabledWorkflow.effectRef),
    ).toBe(true);

    const petSample = await sampleCapability(new Request('http://127.0.0.1/x?kind=pet-action'));
    const petZip = new Uint8Array(await petSample.arrayBuffer());
    const installedPet = await installConfirmedZip(petZip, 'pet.zip');
    expect(installedPet.status).toBe(201);
    const petCap = (await installedPet.json()).data;
    expect(petCap.status).toBe('disabled');
    const petEnabled = await enableCapability(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
      { params: Promise.resolve({ id: petCap.id }) },
    );
    const enabledPet = (await petEnabled.json()).data;
    expect(services.motions.list().some((item) => item.id === enabledPet.effectRef)).toBe(true);
  });

  it('示例包：event-script 落库启停、report-widget 卡片生效', async () => {
    const installSample = async (kind: string) => {
      const sample = await sampleCapability(new Request(`http://127.0.0.1/x?kind=${kind}`));
      const form = new FormData();
      form.append(
        'file',
        new File(
          [new Uint8Array(await sample.arrayBuffer()) as unknown as BlobPart],
          `${kind}.zip`,
          { type: 'application/zip' },
        ),
      );
      return installCapability(
        new Request('http://127.0.0.1/x', { method: 'POST', body: form }),
      );
    };

    const scriptInstall = await installSample('event-script');
    expect(scriptInstall.status).toBe(201);
    const scriptCap = (await scriptInstall.json()).data;
    expect(scriptCap.status).toBe('disabled');
    expect(scriptCap.effectRef).toBeNull();
    const scriptEnabled = await enableCapability(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
      { params: Promise.resolve({ id: scriptCap.id }) },
    );
    const enabledScript = (await scriptEnabled.json()).data;
    expect(enabledScript.effectRef).toBe('usr.goodnight');
    const scripts = createInstalledEventScriptRepository(db);
    expect(scripts.get('usr.goodnight')?.enabled).toBe(true);

    await disableCapability(new Request('http://127.0.0.1/x', { method: 'POST' }), {
      params: Promise.resolve({ id: scriptCap.id }),
    });
    expect(scripts.get('usr.goodnight')?.enabled).toBe(false);

    const widgetInstall = await installSample('report-widget');
    expect(widgetInstall.status).toBe(201);
    const widgetCap = (await widgetInstall.json()).data;
    expect(widgetCap.status).toBe('disabled');
    const widgetEnabled = await enableCapability(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
      { params: Promise.resolve({ id: widgetCap.id }) },
    );
    const enabledWidget = (await widgetEnabled.json()).data;
    expect(enabledWidget.effectRef).toBe('com.example.sample.report-widget');
    expect(
      createReportWidgetRepository(db).get('com.example.sample.report-widget')?.title,
    ).toBe('近 30 天任务成功率');
  });

  it('SEC-02：预览返回指纹与包内文件；缺确认或指纹不符 422；确认后默认停用', async () => {
    const zip = buildSampleSkillPack();
    const preview = await previewZip(zip);
    expect(preview.requiresConfirmation).toBe(true);
    expect(preview.payloadFiles).toEqual(['payload/skill.json']);
    expect(preview.fingerprint).toMatch(/^[a-f0-9]{64}$/);

    const missing = await installCapability(
      new Request('http://127.0.0.1/x', { method: 'POST', body: zipForm(zip) }),
    );
    expect(missing.status).toBe(422);
    const wrong = await installCapability(
      new Request('http://127.0.0.1/x', {
        method: 'POST',
        body: zipForm(zip, 'demo.zip', { confirm: 'true', fingerprint: '0'.repeat(64) }),
      }),
    );
    expect(wrong.status).toBe(422);
    const services = __buildContainerForTest(db, createWebCipher());
    expect(services.capabilities.list()).toEqual([]);

    const installed = await installCapability(
      new Request('http://127.0.0.1/x', {
        method: 'POST',
        body: zipForm(zip, 'demo.zip', { confirm: 'true', fingerprint: preview.fingerprint }),
      }),
    );
    expect(installed.status).toBe(201);
    expect((await installed.json()).data.status).toBe('disabled');
    expect(services.capabilities.list()).toHaveLength(1);
  });
});
