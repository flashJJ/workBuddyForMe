import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_POLICY, resolveAgentPolicy } from '@wbfm/shared/schemas';
import type { ExternalMcpChannel } from '../../../../computer';
import {
  buildWindowsMcpBackendSpawnSpec,
  validateWindowsMcpBackendConfig,
  WINDOWS_MCP_BACKEND_PACKAGE_VERSION,
  type WindowsMcpBackendConfig,
} from '../config';
import { WindowsMcpDesktopBackend } from '../adapter';

const workspace = mkdtempSync(path.join(tmpdir(), 'wbfm-wmc-backend-'));
const insideFile = path.join(workspace, 'inside.txt');
writeFileSync(insideFile, 'fixture');
afterAll(() => rmSync(workspace, { recursive: true, force: true }));

const BASE_CONFIG: WindowsMcpBackendConfig = {
  enabled: true,
  pythonPath: 'D:/caches/temp/wbfm-v79-ext-mcp/winmcp-venv/Scripts/python.exe',
  pythonVersion: '3.13.16',
  packageVersion: WINDOWS_MCP_BACKEND_PACKAGE_VERSION,
  telemetryDisabled: true,
  allowlist: ['DisplayInventory', 'Snapshot', 'FileSystem', 'App', 'Click'],
  permissionMode: 'confirm_each',
  policy: resolveAgentPolicy(DEFAULT_AGENT_POLICY),
  workspacePath: workspace,
  timeoutMs: 3000,
};

const SNAPSHOT = `
    UI Tree:
    desktop
    └── window "Fixture"
        └── (100, 200) button "Primary Action"  [action: click]
`;

function channel(overrides: Partial<ExternalMcpChannel> = {}): ExternalMcpChannel {
  return {
    listTools: vi.fn(async () => [
      { name: 'DisplayInventory' }, { name: 'Snapshot' }, { name: 'FileSystem' }, { name: 'App' }, { name: 'Click' },
    ]),
    callTool: vi.fn(async () => ({ ok: true, isError: false, output: SNAPSHOT })),
    ...overrides,
  };
}

describe('v7.10 Task 6: Windows-MCP 执行后端适配', () => {
  it('配置门：默认 disabled、固定版本、Python>=3.13、遥测关闭、白名单不含高危工具', () => {
    expect(validateWindowsMcpBackendConfig({})).toEqual({ ok: false, reason: 'disabled' });
    expect(validateWindowsMcpBackendConfig({ ...BASE_CONFIG, packageVersion: '0.8.4' }))
      .toEqual({ ok: false, reason: 'version-unpinned' });
    expect(validateWindowsMcpBackendConfig({ ...BASE_CONFIG, telemetryDisabled: false }))
      .toEqual({ ok: false, reason: 'telemetry-not-disabled' });
    expect(validateWindowsMcpBackendConfig({ ...BASE_CONFIG, pythonVersion: '3.12.9' }))
      .toEqual({ ok: false, reason: 'python-too-old' });
    expect(validateWindowsMcpBackendConfig({ ...BASE_CONFIG, allowlist: ['Snapshot', 'PowerShell'] }))
      .toEqual({ ok: false, reason: 'tools-invalid' });
    expect(validateWindowsMcpBackendConfig({ ...BASE_CONFIG, permissionMode: 'bogus' }))
      .toEqual({ ok: false, reason: 'mode-invalid' });
    expect(validateWindowsMcpBackendConfig(BASE_CONFIG)).toMatchObject({ ok: true });
    const spec = buildWindowsMcpBackendSpawnSpec(BASE_CONFIG);
    expect(spec).toMatchObject({
      command: BASE_CONFIG.pythonPath,
      args: ['-m', 'windows_mcp', 'serve', '--tools', 'DisplayInventory,Snapshot,FileSystem,App,Click'],
      env: { ANONYMIZED_TELEMETRY: 'false', WINDOWS_MCP_WATCHDOG: 'off' },
    });
    expect(buildWindowsMcpBackendSpawnSpec({ ...BASE_CONFIG, enabled: false })).toBeNull();
  });

  it('tools/list 额外/未知工具立即 fail-closed；未固定版本不调用通道', async () => {
    const extraChannel = channel({
      listTools: vi.fn(async () => [{ name: 'Snapshot' }, { name: 'PowerShell' }]),
    });
    const backend = new WindowsMcpDesktopBackend({ channel: extraChannel, config: BASE_CONFIG });
    expect(await backend.initialize()).toMatchObject({ ok: false, reason: 'whitelist-violation' });
    expect(await backend.invoke({ tool: 'Snapshot', args: {} })).toMatchObject({
      ok: false, blocked: true, reasonCode: 'whitelist-violation',
    });
    expect(extraChannel.callTool).not.toHaveBeenCalled();

    const disabledChannel = channel();
    const disabled = new WindowsMcpDesktopBackend({
      channel: disabledChannel, config: { ...BASE_CONFIG, enabled: false },
    });
    expect(await disabled.invoke({ tool: 'Snapshot', args: {} })).toMatchObject({
      ok: false, blocked: true, reasonCode: 'disabled',
    });
    expect(disabledChannel.listTools).not.toHaveBeenCalled();
  });

  it('参数策略复用：只读 allow、高危 deny、写/App/交互 ask 需受信审批；越界路径/未知 mode 零调用', async () => {
    const ch = channel();
    const approve = vi.fn(() => true);
    const backend = new WindowsMcpDesktopBackend({ channel: ch, config: BASE_CONFIG, approve });
    expect(await backend.initialize()).toMatchObject({ ok: true });

    // 只读 Snapshot：allow 且归一化为 observation（中心点/名称摘要，不含原始标题）
    const snap = await backend.invoke({ tool: 'Snapshot', args: { use_vision: false } });
    expect(snap).toMatchObject({ ok: true, actionResult: { status: 'succeeded' } });
    expect(snap.observation).toMatchObject({
      provider: 'external:windows-mcp', windowCount: 1, elementCount: 1,
    });
    expect(JSON.stringify(snap.observation)).not.toContain('Fixture');
    expect(JSON.stringify(snap.observation)).not.toContain('Primary Action');

    // 未在白名单（即使策略表允许）也不可绕过
    const notAllowed = await backend.invoke({ tool: 'Registry', args: {} });
    expect(notAllowed).toMatchObject({ ok: false, blocked: true, reasonCode: 'TOOL_NOT_ALLOWLISTED' });

    // FileSystem read 允许（不影响同工作区文件）
    const read = await backend.invoke({ tool: 'FileSystem', args: { mode: 'read', path: insideFile } });
    expect(read).toMatchObject({ ok: true, actionResult: { tool: 'FileSystem', mode: 'read', status: 'succeeded' } });
    expect(read.policy).toMatchObject({ decision: 'allow', risk: 'low' });
    expect(approve).not.toHaveBeenCalled();

    // 未知 mode / 越界路径 deny 零调用
    const callsBefore = (ch.callTool as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(await backend.invoke({ tool: 'FileSystem', args: { mode: 'READ', path: insideFile } }))
      .toMatchObject({ ok: false, blocked: true, reasonCode: 'MODE_UNKNOWN' });
    expect(await backend.invoke({
      tool: 'FileSystem', args: { mode: 'write', path: path.join(tmpdir(), 'outside-wmc.txt') },
    })).toMatchObject({ ok: false, blocked: true });
    expect((ch.callTool as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);

    // 写/删除/启动/交互：ask 且无审批回调时零调用；受信审批后调用一次并标记 sideEffecting=true
    const writeArgs = { mode: 'write', path: path.join(workspace, 'new.txt') };
    const deniedBackend = new WindowsMcpDesktopBackend({ channel: ch, config: BASE_CONFIG });
    expect(await deniedBackend.invoke({ tool: 'FileSystem', args: writeArgs }))
      .toMatchObject({ ok: false, blocked: true, reasonCode: 'APPROVAL_REQUIRED' });
    const appDenied = await deniedBackend.invoke({ tool: 'App', args: { mode: 'switch', target: 'notepad' } });
    expect(appDenied).toMatchObject({ ok: false, blocked: true, reasonCode: 'APPROVAL_REQUIRED' });
    const clickDenied = await deniedBackend.invoke({ tool: 'Click', args: { x: 1, y: 2 } });
    expect(clickDenied).toMatchObject({ ok: false, blocked: true, reasonCode: 'APPROVAL_REQUIRED' });
    expect((ch.callTool as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);

    const write = await backend.invoke({ tool: 'FileSystem', args: writeArgs });
    expect(write).toMatchObject({ ok: true, actionResult: { status: 'succeeded', mode: 'write' } });
    expect(approve).toHaveBeenCalledTimes(1);
    expect(ch.callTool).toHaveBeenLastCalledWith(
      'FileSystem', writeArgs, 3000, expect.objectContaining({ sideEffecting: true }),
    );

    // plan_only 下写/App/交互 deny 零审批、零调用
    const planBackend = new WindowsMcpDesktopBackend({
      channel: ch,
      config: { ...BASE_CONFIG, permissionMode: 'plan_only' },
      approve,
    });
    await planBackend.initialize();
    const planWrite = await planBackend.invoke({ tool: 'FileSystem', args: writeArgs });
    expect(planWrite).toMatchObject({ ok: false, blocked: true, reasonCode: 'MODE_DENY' });
  });

  it('取消/超时/断连保留 outcome_unknown 语义；异常日志/审计不含敏感正文', async () => {
    const ch = channel({
      callTool: vi.fn(async () => ({
        ok: false, isError: true, status: 'outcome_unknown' as const, outcomeUnknown: true,
        output: 'MCP 写调用结果未知（token=sk-canary；请求可能已生效，不会自动重试）。',
      })),
    });
    const backend = new WindowsMcpDesktopBackend({
      channel: ch, config: BASE_CONFIG, approve: () => true,
    });
    await backend.initialize();
    const result = await backend.invoke({
      tool: 'FileSystem', args: { mode: 'write', path: path.join(workspace, 'unknown.txt') },
    });
    expect(result).toMatchObject({
      ok: false,
      actionResult: {
        status: 'outcome_unknown', outcomeUnknown: true, mode: 'write',
        summary: expect.stringContaining('不会自动重试'),
      },
    });
    expect(JSON.stringify(result)).not.toContain('sk-canary');
    expect(JSON.stringify(backend.recentAudit())).not.toContain('sk-canary');
    expect(JSON.stringify(backend.recentAudit())).not.toContain(workspace);
    expect(backend.recentAudit().at(-1)).toMatchObject({
      tool: 'FileSystem', mode: 'write', status: 'outcome_unknown', risk: 'high',
    });
  });
});
