import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildSampleSkillPack,
} from '../samples';
import {
  buildTestMcpPack,
  buildTestPack,
  hashOf,
  installConfirmed,
} from '../capability-test-helpers';
import {
  createCapabilityServiceHarness,
  disposeCapabilityServiceHarness,
  type CapabilityServiceHarness,
} from './capability-service-fixtures';
import { bumpPackVersion } from '../capability-upgrade-test-helpers';

function secretMcpPack(): Uint8Array {
  const server = JSON.stringify({
    name: 'preview-http',
    transport: 'http',
    url: 'https://mcp.example.test/sse',
    args: ['--flag'],
    env: { API_KEY: 'super-secret', LOG_LEVEL: 'debug' },
    headers: { Authorization: 'Bearer top-secret', 'X-Trace': 'trace-1' },
  });
  return buildTestPack(
    {
      id: 'com.test.preview.http',
      version: '1.0.0',
      kind: 'mcp',
      name: '预览用 MCP',
      permissions: ['mcp:connect'],
      entry: 'payload/server.json',
      dependencies: [],
      checksums: { 'payload/server.json': hashOf(server) },
    },
    { 'payload/server.json': server },
  );
}

function invalidSkillPack(): Uint8Array {
  const skill = '{}';
  return buildTestPack(
    {
      id: 'com.test.preview.badskill',
      version: '1.0.0',
      kind: 'skill',
      name: '坏技能',
      permissions: ['skill:install'],
      entry: 'payload/skill.json',
      dependencies: [],
      checksums: { 'payload/skill.json': hashOf(skill) },
    },
    { 'payload/skill.json': skill },
  );
}

describe('v7.70 SEC-02 能力包安装预览与显式确认', () => {
  let db: CapabilityServiceHarness['db'];
  let root: string;
  let mcp: CapabilityServiceHarness['mcp'];
  let skills: CapabilityServiceHarness['skills'];
  let eventScripts: CapabilityServiceHarness['eventScripts'];
  let service: CapabilityServiceHarness['service'];
  let audit: CapabilityServiceHarness['audit'];

  beforeEach(() => {
    ({ db, root, mcp, skills, eventScripts, service, audit } = createCapabilityServiceHarness());
  });

  afterEach(() => disposeCapabilityServiceHarness(db));

  it('预览 MCP：展示命令/参数/环境/URL/请求头并隐藏敏感值，不落盘不启动', () => {
    const preview = service.preview(buildTestMcpPack());
    expect(preview).toMatchObject({
      id: 'com.test.mcp',
      kind: 'mcp',
      requiresConfirmation: true,
      signatureStatus: 'none',
      payloadFiles: ['payload/server.json'],
    });
    expect(preview.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(preview.mcp).toMatchObject({
      transport: 'stdio',
      command: 'node',
      args: ['server.js'],
    });
    expect(mcp.createServer).not.toHaveBeenCalled();
    expect(service.list()).toEqual([]);
    expect(existsSync(join(root, 'capabilities', preview.id))).toBe(false);

    const httpPreview = service.preview(secretMcpPack());
    expect(httpPreview.mcp).toMatchObject({
      transport: 'http',
      url: 'https://mcp.example.test/sse',
      args: ['--flag'],
    });
    const env = new Map(httpPreview.mcp!.env.map((entry) => [entry.name, entry]));
    expect(env.get('API_KEY')).toMatchObject({ value: '******', sensitive: true });
    expect(env.get('LOG_LEVEL')).toMatchObject({ value: 'debug', sensitive: false });
    const headers = new Map(httpPreview.mcp!.headers.map((entry) => [entry.name, entry]));
    expect(headers.get('Authorization')).toMatchObject({ value: '******', sensitive: true });
    expect(headers.get('X-Trace')).toMatchObject({ value: 'trace-1', sensitive: false });
    const serialized = JSON.stringify(httpPreview);
    expect(serialized).not.toContain('super-secret');
    expect(serialized).not.toContain('top-secret');
  });

  it('预览技能：校验清单并列出包内文件；坏清单在确认前就被拒绝', () => {
    const preview = service.preview(buildSampleSkillPack());
    expect(preview).toMatchObject({
      id: 'com.wbfm.sample.capability-demo',
      kind: 'skill',
      requiresConfirmation: true,
      payloadFiles: ['payload/skill.json'],
    });
    expect(skills.list().some((item) => item.name === 'capability-demo')).toBe(false);
    expect(() => service.preview(invalidSkillPack())).toThrow(/技能清单校验失败/);
    expect(service.list()).toEqual([]);
  });

  it('安装确认：mcp/skill 缺少或错误指纹被拒并记失败审计，不落库、不启动', () => {
    for (const pack of [buildTestMcpPack(), buildSampleSkillPack()]) {
      expect(() => service.install(pack)).toThrow(/必须预览并显式确认/);
      expect(() => service.install(pack, { confirmedFingerprint: '0'.repeat(64) })).toThrow(
        /必须预览并显式确认/,
      );
    }
    expect(service.list()).toEqual([]);
    expect(mcp.createServer).not.toHaveBeenCalled();
    expect(skills.list().some((item) => item.name === 'capability-demo')).toBe(false);
    const failures = audit.safeAppend.mock.calls
      .map(([entry]) => entry as { kind: string; decision?: string | null })
      .filter((entry) => entry.kind === 'capability_install_failed');
    expect(failures).toHaveLength(4);
    expect(failures.every((entry) => entry.decision === 'deny')).toBe(true);
  });

  it('安装默认停用：确认后只落库与审计，显式启用才创建 effect', () => {
    const bytes = buildTestMcpPack();
    const preview = service.preview(bytes);
    const installed = service.install(bytes, { confirmedFingerprint: preview.fingerprint });
    expect(installed).toMatchObject({ status: 'disabled', effectRef: null });
    expect(mcp.createServer).not.toHaveBeenCalled();
    expect(audit.safeAppend).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'capability_installed',
        tool: 'com.test.mcp',
        decision: 'allow',
        outcome: expect.stringContaining('status:disabled'),
      }),
    );
    const outcome = (audit.safeAppend.mock.calls.at(-1)?.[0] as { outcome: string }).outcome;
    expect(outcome).toContain('signature:none');
    expect(outcome).toContain('source:manual');

    const enabled = service.enable(installed.id);
    expect(enabled).toMatchObject({ status: 'enabled', effectRef: 'server-1' });
    expect(mcp.createServer).toHaveBeenCalledTimes(1);
  });

  it('安装失败审计：重复安装记录失败事件且不删除既有包或目录', () => {
    const bytes = buildTestMcpPack();
    const preview = service.preview(bytes);
    installConfirmed(service, bytes);
    audit.safeAppend.mockClear();
    expect(() =>
      service.install(bytes, { confirmedFingerprint: preview.fingerprint }),
    ).toThrow(/已安装/);
    expect(audit.safeAppend).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'capability_install_failed',
        tool: 'com.test.mcp',
        decision: 'deny',
        reasonCode: 'install_failed',
      }),
    );
    expect(service.list()).toHaveLength(1);
    expect(existsSync(join(root, 'capabilities', 'com.test.mcp'))).toBe(true);
    expect(mcp.createServer).not.toHaveBeenCalled();
  });

  it('升级确认：mcp 升级缺少预览指纹被拒；预览后可升级且保持停用', () => {
    const v1 = buildTestMcpPack();
    const installed = installConfirmed(service, v1);
    const v2 = bumpPackVersion(v1, '2.0.0');
    expect(() => service.upgrade(installed.id, v2)).toThrow(/升级前必须预览并显式确认/);
    expect(service.list().find((item) => item.id === installed.id)).toMatchObject({
      version: '1.0.0',
      status: 'disabled',
      effectRef: null,
    });

    const preview = service.previewUpgrade(installed.id, v2);
    expect(preview).toMatchObject({
      id: 'com.test.mcp',
      version: '2.0.0',
      requiresConfirmation: true,
    });
    expect(preview.mcp).toMatchObject({ command: 'node', args: ['server.js'] });
    const upgraded = service.upgrade(installed.id, v2, {
      confirmedFingerprint: preview.fingerprint,
    });
    expect(upgraded.capability).toMatchObject({
      version: '2.0.0',
      status: 'disabled',
      effectRef: null,
    });
    expect(mcp.createServer).not.toHaveBeenCalled();
  });

  it('剧本 id 跨包占用：第二个包安装为停用，启用被拒且不改变原有归属', () => {
    const first = service.install(service.sample('event-script'));
    service.enable(first.id);
    const script = JSON.stringify({
      definition: {
        id: 'usr.goodnight',
        title: '另一个晚安',
        priority: 1,
        interruptPolicy: 'ignore',
        cooldownMs: 3_600_000,
        maxPerDay: 2,
        speechLock: 'queue',
        steps: [
          { kind: 'expression', tag: 'joy' },
          { kind: 'speech', text: '晚安。' },
        ],
      },
      trigger: { kind: 'phrase', phrases: ['晚安'] },
    });
    const custom = buildTestPack(
      {
        id: 'com.test.script',
        version: '1.0.0',
        kind: 'event-script',
        name: '冲突剧本',
        description: '与示例剧本同 id',
        permissions: ['events:write'],
        entry: 'payload/script.json',
        dependencies: [],
        checksums: { 'payload/script.json': hashOf(script) },
      },
      { 'payload/script.json': script },
    );
    const customInstalled = service.install(custom);
    expect(customInstalled.status).toBe('disabled');
    expect(() => service.enable(customInstalled.id)).toThrow(/已被其它能力包占用/);
    expect(service.list().map((item) => item.id)).toEqual([
      'com.example.sample.event-script',
      'com.test.script',
    ]);
    expect(eventScripts.get('usr.goodnight')?.packId).toBe('com.example.sample.event-script');
    expect(service.list().find((item) => item.id === 'com.test.script')).toMatchObject({
      status: 'disabled',
      effectRef: null,
    });
  });
});
