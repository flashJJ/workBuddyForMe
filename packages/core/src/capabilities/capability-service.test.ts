import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createCapabilityServiceHarness,
  disposeCapabilityServiceHarness,
  type CapabilityServiceHarness,
} from './__tests__/capability-service-fixtures';
import {
  buildFakeVrma,
  buildTestMcpPack,
  buildTestPack,
  hashOf,
  installConfirmed,
} from './capability-test-helpers';
import { buildSamplePack, buildSampleSkillPack } from './samples';

describe('v2.10 能力包服务', () => {
  let db: CapabilityServiceHarness['db'];
  let skills: CapabilityServiceHarness['skills'];
  let mcp: CapabilityServiceHarness['mcp'];
  let workflows: CapabilityServiceHarness['workflows'];
  let motions: CapabilityServiceHarness['motions'];
  let eventScripts: CapabilityServiceHarness['eventScripts'];
  let reportWidgets: CapabilityServiceHarness['reportWidgets'];
  let service: CapabilityServiceHarness['service'];
  let audit: CapabilityServiceHarness['audit'];

  beforeEach(() => {
    ({ db, skills, mcp, workflows, motions, eventScripts, reportWidgets, service, audit } = createCapabilityServiceHarness());
  });

  afterEach(() => disposeCapabilityServiceHarness(db));

  it('示例技能包：安装默认停用，显式启用后技能出现；停用/卸载后效果消失', () => {
    const installed = installConfirmed(service, buildSampleSkillPack());
    expect(installed.status).toBe('disabled');
    expect(installed.effectRef).toBeNull();
    expect(skills.list().some((item) => item.name === 'capability-demo')).toBe(false);

    const enabled = service.enable(installed.id);
    expect(enabled.status).toBe('enabled');
    expect(enabled.effectRef).toBe('capability-demo');
    expect(skills.list().some((item) => item.name === 'capability-demo')).toBe(true);
    expect(skills.getEnabledSkills().map((item) => item.name)).toContain('capability-demo');

    const disabled = service.disable(installed.id);
    expect(disabled.status).toBe('disabled');
    expect(skills.list().some((item) => item.name === 'capability-demo')).toBe(false);

    const reenabled = service.enable(installed.id);
    expect(reenabled.status).toBe('enabled');
    expect(skills.list().some((item) => item.name === 'capability-demo')).toBe(true);

    service.uninstall(installed.id);
    expect(service.list()).toEqual([]);
    expect(skills.list().some((item) => item.name === 'capability-demo')).toBe(false);
  });

  it('MCP 包：安装只落库为 disabled，不启动服务器；显式启用/停用才创建/移除', () => {
    const installed = installConfirmed(service, buildTestMcpPack());
    expect(installed.status).toBe('disabled');
    expect(installed.effectRef).toBeNull();
    expect(mcp.createServer).not.toHaveBeenCalled();

    const enabled = service.enable(installed.id);
    expect(enabled.effectRef).toBe('server-1');
    expect(mcp.createServer).toHaveBeenCalledTimes(1);

    service.disable(installed.id);
    expect(mcp.removeServer).toHaveBeenCalledWith('server-1');
    expect(service.list()[0]!.status).toBe('disabled');
  });

  it('SEC-02：安装写 capability_installed 审计（含 kind/version/status/signature）', () => {
    const installed = installConfirmed(service, buildTestMcpPack());
    expect(audit.safeAppend).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'capability_installed',
      actor: 'user',
      tool: installed.id,
      decision: 'allow',
      outcome: expect.stringContaining('status:disabled'),
    }));
    expect(audit.safeAppend).toHaveBeenLastCalledWith(expect.objectContaining({
      outcome: expect.stringContaining('source:manual'),
    }));
    expect(JSON.stringify(audit.safeAppend.mock.calls.at(-1))).not.toContain('command');
  });

  it('v7.70：能力包 MCP 服务器名含冒号等非法字符在启用前拒绝，不创建服务器', () => {
    const server = JSON.stringify({ name: 'bad:name', transport: 'stdio', command: 'node' });
    const pack = buildTestPack(
      {
        id: 'com.test.badmcp',
        version: '1.0.0',
        kind: 'mcp',
        name: '非法名 MCP',
        permissions: ['mcp:connect'],
        entry: 'payload/server.json',
        dependencies: [],
        checksums: { 'payload/server.json': hashOf(server) },
      },
      { 'payload/server.json': server },
    );
    expect(() => service.install(pack)).toThrow(/MCP 配置校验失败|仅允许字母/);
    expect(mcp.createServer).not.toHaveBeenCalled();
  });

  it('校验和/权限/依赖/重复安装 fail-closed', () => {
    expect(() => service.install(buildTestPack({
      id: 'com.test.badsum',
      version: '1.0.0',
      kind: 'skill',
      name: '坏校验和',
      permissions: ['skill:install'],
      entry: 'payload/skill.json',
      dependencies: [],
      checksums: { 'payload/skill.json': 'a'.repeat(64) },
    }, { 'payload/skill.json': '{}' }))).toThrow(/校验和不匹配/);

    expect(() => service.install(buildTestPack({
      id: 'com.test.noperm',
      version: '1.0.0',
      kind: 'skill',
      name: '缺权限',
      permissions: [],
      entry: 'payload/skill.json',
      dependencies: [],
      checksums: { 'payload/skill.json': hashOf('{}') },
    }, { 'payload/skill.json': '{}' }))).toThrow(/缺少必需权限/);

    const depSkill = JSON.stringify({ name: 'dep-skill', description: '缺依赖测试' });
    expect(() => installConfirmed(service, buildTestPack({
      id: 'com.test.dep',
      version: '1.0.0',
      kind: 'skill',
      name: '缺依赖',
      permissions: ['skill:install'],
      entry: 'payload/skill.json',
      dependencies: [{ id: 'com.base' }],
      checksums: { 'payload/skill.json': hashOf(depSkill) },
    }, { 'payload/skill.json': depSkill }))).toThrow(/依赖未安装/);

    const sample = buildSampleSkillPack();
    installConfirmed(service, sample);
    expect(() => installConfirmed(service, sample)).toThrow(/已安装/);
  });

  it('工作流示例包：安装停用，显式启用后发布；停用保留行，再启用复用，卸载删除', () => {
    const installed = service.install(buildSamplePack('workflow'));
    expect(installed.status).toBe('disabled');
    expect(installed.effectRef).toBeNull();
    const enabled = service.enable(installed.id);
    expect(enabled.status).toBe('enabled');
    const ref = enabled.effectRef!;
    const workflow = workflows.getWorkflow(ref);
    expect(workflow?.status).toBe('published');
    expect(workflow?.originCapabilityId).toBe(installed.id);
    expect(workflows.getCurrentVersion(ref)?.graph.nodes.length).toBeGreaterThan(0);

    const disabled = service.disable(installed.id);
    expect(disabled.status).toBe('disabled');
    expect(workflows.getWorkflow(ref)?.status).toBe('disabled');

    const reenabled = service.enable(installed.id);
    expect(reenabled.status).toBe('enabled');
    expect(reenabled.effectRef).toBe(ref);
    expect(workflows.listWorkflows()).toHaveLength(1);

    service.uninstall(installed.id);
    expect(service.list()).toEqual([]);
    expect(workflows.getWorkflow(ref)).toBeNull();
  });

  it('工作流有运行记录：卸载保留禁用行并标注来源包', () => {
    const installed = service.install(buildSamplePack('workflow'));
    const enabled = service.enable(installed.id);
    const ref = enabled.effectRef!;
    db.prepare(
      'INSERT INTO workflow_runs(id, workflow_id, version, created_at) VALUES (?,?,?,?)',
    ).run('run-1', ref, 1, new Date().toISOString());

    service.uninstall(installed.id);
    expect(service.list()).toEqual([]);
    const workflow = workflows.getWorkflow(ref);
    expect(workflow?.status).toBe('disabled');
    expect(workflow?.originCapabilityId).toBe(installed.id);
  });

  it('动作示例包：安装停用，启用后进动作池，停用/卸载移除', () => {
    const installed = service.install(
      buildSamplePack('pet-action', { motionAsset: buildFakeVrma() }),
    );
    expect(installed.status).toBe('disabled');
    expect(motions.list()).toHaveLength(0);
    const enabled = service.enable(installed.id);
    expect(motions.list().some((item) => item.id === enabled.effectRef)).toBe(true);

    service.disable(installed.id);
    expect(motions.list()).toHaveLength(0);

    const reenabled = service.enable(installed.id);
    expect(reenabled.status).toBe('enabled');
    expect(motions.list()).toHaveLength(1);

    service.uninstall(installed.id);
    expect(service.list()).toEqual([]);
    expect(motions.list()).toHaveLength(0);
  });

  it('示例包：mcp 模板安装被拒，其余类型可下载', () => {
    expect(() => service.sample('mcp')).not.toThrow();
    expect(() => service.install(service.sample('mcp'))).toThrow(/必须提供 url/);
    for (const kind of [
      'skill',
      'workflow',
      'pet-action',
      'event-script',
      'report-widget',
      'motion-pack',
      'scene-pack',
      'prop-pack',
    ] as const) {
      expect(service.sample(kind).byteLength).toBeGreaterThan(0);
    }
  });

  it('剧本示例包：安装停用，启用后生效；停用保留行，卸载删除', () => {
    const installed = service.install(buildSamplePack('event-script'));
    expect(eventScripts.get('usr.goodnight')).toBeNull();
    const enabled = service.enable(installed.id);
    expect(enabled.effectRef).toBe('usr.goodnight');
    expect(eventScripts.get('usr.goodnight')?.enabled).toBe(true);

    const disabled = service.disable(installed.id);
    expect(disabled.status).toBe('disabled');
    expect(eventScripts.get('usr.goodnight')?.enabled).toBe(false);

    service.enable(installed.id);
    expect(eventScripts.get('usr.goodnight')?.enabled).toBe(true);

    service.uninstall(installed.id);
    expect(eventScripts.get('usr.goodnight')).toBeNull();
  });

  it('报告卡片示例包：安装停用，启用后可查，停用/卸载移除', () => {
    const installed = service.install(buildSamplePack('report-widget'));
    expect(reportWidgets.listEnabled()).toHaveLength(0);
    const enabled = service.enable(installed.id);
    expect(enabled.effectRef).toBe('com.example.sample.report-widget');
    expect(reportWidgets.listEnabled().map((item) => item.id)).toContain(enabled.effectRef);

    service.disable(installed.id);
    expect(reportWidgets.listEnabled()).toHaveLength(0);

    service.enable(installed.id);
    expect(reportWidgets.listEnabled()).toHaveLength(1);

    service.uninstall(installed.id);
    expect(reportWidgets.listEnabled()).toHaveLength(0);
  });

  it('v4.0：动效内容包示例可安装、停用与卸载', () => {
    const installed = service.install(service.sample('motion-pack'));
    expect(installed.kind).toBe('motion-pack');
    expect(installed.status).toBe('disabled');
    const enabled = service.enable(installed.id);
    expect(enabled.effectRef).toBe('com.example.sample.motion-pack');

    expect(service.disable(installed.id).status).toBe('disabled');
    expect(service.enable(installed.id).status).toBe('enabled');
    service.uninstall(installed.id);
    expect(service.list().some((item) => item.id === installed.id)).toBe(false);
  });

});
