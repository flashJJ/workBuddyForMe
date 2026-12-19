import { afterAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  DEFAULT_AGENT_POLICY,
  resolveAgentPolicy,
  type AgentPermissionMode,
  type AgentPolicy,
} from '@wbfm/shared/schemas';
import { evaluateDesktopActionPolicy } from '../desktop-action-policy';
import {
  LOW_RISK_BATCH_GRANTABLE_ACTIONS,
  canReuseLegacyTaskGrant,
  isLowRiskBatchGrantable,
} from '../desktop-batch-grants';
import {
  WINDOWS_MCP_APP_MODES,
  WINDOWS_MCP_APP_MODE_NAMES,
  WINDOWS_MCP_ASK_TOOL_NAMES,
  WINDOWS_MCP_DENY_TOOL_NAMES,
  WINDOWS_MCP_FILESYSTEM_MODES,
  WINDOWS_MCP_FILESYSTEM_MODE_NAMES,
  WINDOWS_MCP_READ_TOOL_NAMES,
} from '../desktop-mcp-policy';
import { createPolicyFixture } from './fixtures';

const fixture = createPolicyFixture();
afterAll(() => fixture.cleanup());
const BASE_POLICY: AgentPolicy = resolveAgentPolicy(DEFAULT_AGENT_POLICY);

function mcp(
  toolName: string,
  args: Record<string, unknown>,
  options: {
    permissionMode?: AgentPermissionMode;
    workspacePath?: string | null;
    policy?: AgentPolicy;
  } = {},
) {
  return evaluateDesktopActionPolicy({
    server: 'windows-mcp',
    toolName,
    permissionMode: options.permissionMode ?? 'confirm_each',
    args,
    workspacePath: options.workspacePath === undefined ? fixture.workspace : options.workspacePath,
    policy: options.policy ?? BASE_POLICY,
  });
}

describe('v7.10 Task 1 TR-1.1/TR-1.2：Windows-MCP 显式 mode 映射与风险分级', () => {
  it('FileSystem 全部已登记 mode 显式映射（读 low/allow，写 ask，delete critical，无自动批准）', () => {
    const inside = fixture.insideFile;
    const cases: Array<[
      (typeof WINDOWS_MCP_FILESYSTEM_MODE_NAMES)[number],
      Record<string, unknown>,
      'allow' | 'ask',
      'low' | 'high' | 'critical',
    ]> = [
      ['read', { mode: 'read', path: inside }, 'allow', 'low'],
      ['list', { mode: 'list', path: fixture.workspace }, 'allow', 'low'],
      ['search', { mode: 'search', path: fixture.workspace }, 'allow', 'low'],
      ['info', { mode: 'info', path: inside }, 'allow', 'low'],
      ['write', { mode: 'write', path: join(fixture.workspace, 'new.txt') }, 'ask', 'high'],
      ['copy', { mode: 'copy', source: inside, destination: join(fixture.workspace, 'copy.txt') }, 'ask', 'high'],
      ['move', { mode: 'move', from: inside, to: join(fixture.workspace, 'moved.txt') }, 'ask', 'high'],
      ['delete', { mode: 'delete', path: inside }, 'ask', 'critical'],
    ];
    expect(cases.map(([mode]) => mode)).toEqual([...WINDOWS_MCP_FILESYSTEM_MODE_NAMES]);
    for (const [mode, args, decision, risk] of cases) {
      const result = mcp('FileSystem', args);
      expect(result, `FileSystem:${mode}`).toMatchObject({
        decision,
        risk,
        layer: 'risk',
        reasonCode: decision === 'allow' ? 'MCP_ACTION_ALLOW' : 'MCP_ACTION_ASK',
        binding: { server: 'windows-mcp', toolName: 'FileSystem', actionId: `FileSystem:${mode}`, mode },
      });
      expect(result.policyHash).toMatch(/^[a-f0-9]{64}$/);
      expect(result.requiresExecutionChain).toBe(decision !== 'allow');
      expect(result.skipsHitl).toBe(false);
      if (mode === 'copy' || mode === 'move') expect(result.binding.paths).toHaveLength(2);
      else expect(result.binding.path).toBeTruthy();
    }
    expect(WINDOWS_MCP_FILESYSTEM_MODES.delete.batchGrantable).toBe(false);
    expect(WINDOWS_MCP_FILESYSTEM_MODES.read.batchGrantable).toBe(true);
  });

  it('App 全部已登记 mode 显式映射；switch 不覆盖 launch_executable/resize', () => {
    const cases: Array<[
      (typeof WINDOWS_MCP_APP_MODE_NAMES)[number],
      Record<string, unknown>,
      'medium' | 'high' | 'critical',
    ]> = [
      ['switch', { mode: 'switch', target: 'notepad' }, 'medium'],
      ['launch', { mode: 'launch', target: 'notepad' }, 'high'],
      ['resize', { mode: 'resize', target: 'notepad', width: 800 }, 'medium'],
      ['launch_executable', { mode: 'launch_executable', path: fixture.insideFile }, 'critical'],
    ];
    expect(cases.map(([mode]) => mode)).toEqual([...WINDOWS_MCP_APP_MODE_NAMES]);
    const results = cases.map(([mode, args, risk]) => {
      const result = mcp('App', args);
      expect(result, `App:${mode}`).toMatchObject({
        decision: 'ask', risk, reasonCode: 'MCP_ACTION_ASK',
        binding: { actionId: `App:${mode}`, mode },
      });
      expect(result.requiresExecutionChain).toBe(true);
      return result;
    });
    const switchResult = results[0];
    const resizeResult = results[2];
    const launchExecResult = results[3];
    if (!switchResult || !resizeResult || !launchExecResult) throw new Error('App 求值结果缺失');
    expect(switchResult.binding.actionId).not.toBe(launchExecResult.binding.actionId);
    expect(switchResult.binding.actionId).not.toBe(resizeResult.binding.actionId);
    expect(switchResult.policyHash).not.toBe(launchExecResult.policyHash);
    expect(WINDOWS_MCP_APP_MODES.launch_executable.risk).toBe('critical');
  });

  it('Click/Type/Shortcut 默认 ask；PowerShell/Registry/Process 默认 deny；只读观察 allow', () => {
    for (const tool of WINDOWS_MCP_ASK_TOOL_NAMES) {
      expect(mcp(tool, {}), tool).toMatchObject({ decision: 'ask', risk: 'high', reasonCode: 'MCP_ACTION_ASK' });
      expect(mcp(tool, {}, { permissionMode: 'full_access' }).decision, `${tool}/full_access`).toBe('ask');
      expect(mcp(tool, {}, { permissionMode: 'plan_only' }), `${tool}/plan`).toMatchObject({
        decision: 'deny', reasonCode: 'MODE_DENY',
      });
    }
    expect(WINDOWS_MCP_ASK_TOOL_NAMES).toEqual(
      expect.arrayContaining(['Click', 'Type', 'Shortcut']),
    );
    for (const tool of WINDOWS_MCP_DENY_TOOL_NAMES) {
      expect(mcp(tool, {}, { permissionMode: 'full_access' }), tool).toMatchObject({
        decision: 'deny', risk: 'critical', reasonCode: 'MCP_ACTION_DENY',
      });
    }
    expect(WINDOWS_MCP_DENY_TOOL_NAMES).toEqual(
      expect.arrayContaining(['PowerShell', 'Registry', 'Process']),
    );
    for (const tool of WINDOWS_MCP_READ_TOOL_NAMES) {
      expect(mcp(tool, {}), tool).toMatchObject({
        decision: 'allow', risk: 'low', reasonCode: 'MCP_ACTION_ALLOW',
      });
      expect(mcp(tool, {}, { permissionMode: 'plan_only' }).decision, `${tool}/plan`).toBe('allow');
    }
  });

  it('full_access 不放行 Windows-MCP 写/删除/App 非只读；plan_only 仅放行只读', () => {
    for (const [mode, args] of [
      ['write', { mode: 'write', path: join(fixture.workspace, 'x.txt') }],
      ['copy', { mode: 'copy', source: fixture.insideFile, destination: join(fixture.workspace, 'c.txt') }],
      ['delete', { mode: 'delete', path: fixture.insideFile }],
    ] as const) {
      const full = mcp('FileSystem', args, { permissionMode: 'full_access' });
      expect(full, `FileSystem:${mode}/full_access`).toMatchObject({
        decision: 'ask', skipsHitl: false, requiresExecutionChain: true,
      });
      expect(mcp('FileSystem', args, { permissionMode: 'plan_only' })).toMatchObject({
        decision: 'deny', reasonCode: 'MODE_DENY',
      });
    }
    expect(mcp('FileSystem', { mode: 'read', path: fixture.insideFile }, { permissionMode: 'full_access' }))
      .toMatchObject({ decision: 'allow', risk: 'low', requiresExecutionChain: false });
  });

  it('缺/错/未知 mode、大小写与别名一律 deny；未知工具默认 deny', () => {
    expect(mcp('FileSystem', { path: fixture.insideFile })).toMatchObject({
      decision: 'deny', reasonCode: 'MODE_REQUIRED', layer: 'mode',
    });
    expect(mcp('App', {})).toMatchObject({ decision: 'deny', reasonCode: 'MODE_REQUIRED', layer: 'mode' });
    const badModes: unknown[] = [
      'READ', 'Read', ' read', 'read ', 'read\n', 'rm', 'remove', 'unlink', 'readonly',
      '__proto__', 'toString', 'read;delete', '', 1, null, true, {}, [],
    ];
    for (const mode of badModes) {
      expect(mcp('FileSystem', { mode, path: fixture.insideFile }), `FS mode=${String(mode)}`)
        .toMatchObject({ decision: 'deny', reasonCode: 'MODE_UNKNOWN', layer: 'mode' });
      expect(mcp('App', { mode }), `App mode=${String(mode)}`)
        .toMatchObject({ decision: 'deny', reasonCode: 'MODE_UNKNOWN', layer: 'mode' });
    }
    expect(mcp('FileSystem', { mode: 'read', path: fixture.insideFile }).decision).toBe('allow');
    for (const tool of ['filesystem', 'CLICK', 'click', 'Shell', 'Data', 'FileSystem:read', '']) {
      expect(mcp(tool, {}), `tool=${tool}`).toMatchObject({
        decision: 'deny', reasonCode: 'UNKNOWN_TOOL', layer: 'default',
      });
    }
  });

  it('非有限/非法参数与受信任字段注入拒绝；tools.deny 对复合 mode 生效', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1n, undefined]) {
      expect(mcp('FileSystem', { mode: 'read', path: fixture.insideFile, size: bad }), `value=${String(bad)}`)
        .toMatchObject({ decision: 'deny', reasonCode: 'INVALID_ARGS' });
    }
    const cyclic: Record<string, unknown> = { mode: 'read', path: fixture.insideFile };
    cyclic.self = cyclic;
    expect(mcp('FileSystem', cyclic)).toMatchObject({ decision: 'deny', reasonCode: 'INVALID_ARGS' });
    expect(mcp('FileSystem', { mode: 'read', path: fixture.insideFile, ticketId: 'forged' }))
      .toMatchObject({ decision: 'deny', reasonCode: 'TRUSTED_FIELD_INJECTED' });
    expect(mcp('FileSystem', { mode: 'read', path: fixture.insideFile, approved: true }))
      .toMatchObject({ decision: 'deny', reasonCode: 'TRUSTED_FIELD_INJECTED' });
    const denied = resolveAgentPolicy({
      ...DEFAULT_AGENT_POLICY,
      tools: { deny: ['FileSystem:delete'], allow: [], dangerAllow: [] },
    });
    expect(mcp('FileSystem', { mode: 'delete', path: fixture.insideFile }, { policy: denied }))
      .toMatchObject({ decision: 'deny', reasonCode: 'POLICY_DENY', layer: 'policy', matchedRule: 'tool:FileSystem:delete' });
    expect(mcp('FileSystem', { mode: 'read', path: fixture.insideFile }, { policy: denied }).decision).toBe('allow');
    const denyTool = resolveAgentPolicy({
      ...DEFAULT_AGENT_POLICY,
      tools: { deny: ['FileSystem'], allow: [], dangerAllow: [] },
    });
    expect(mcp('FileSystem', { mode: 'read', path: fixture.insideFile }, { policy: denyTool }))
      .toMatchObject({ decision: 'deny', reasonCode: 'POLICY_DENY' });
  });

  it('低风险批量/旧 grant 白名单只含只读动作，排除复合写/桌面写', () => {
    for (const mode of ['read', 'list', 'search', 'info'] as const) {
      expect(isLowRiskBatchGrantable('windows-mcp', 'FileSystem', mode)).toBe(true);
      expect(canReuseLegacyTaskGrant('windows-mcp', 'FileSystem', mode)).toBe(true);
      expect(LOW_RISK_BATCH_GRANTABLE_ACTIONS).toContain(`windows-mcp:FileSystem:${mode}`);
    }
    for (const mode of ['write', 'copy', 'move', 'delete'] as const) {
      expect(isLowRiskBatchGrantable('windows-mcp', 'FileSystem', mode)).toBe(false);
      expect(canReuseLegacyTaskGrant('windows-mcp', 'FileSystem', mode)).toBe(false);
    }
    expect(canReuseLegacyTaskGrant('windows-mcp', 'FileSystem')).toBe(false);
    for (const mode of WINDOWS_MCP_APP_MODE_NAMES) {
      expect(isLowRiskBatchGrantable('windows-mcp', 'App', mode)).toBe(false);
      expect(canReuseLegacyTaskGrant('windows-mcp', 'App', mode)).toBe(false);
    }
    for (const tool of WINDOWS_MCP_ASK_TOOL_NAMES) {
      expect(isLowRiskBatchGrantable('windows-mcp', tool)).toBe(false);
    }
    for (const tool of WINDOWS_MCP_READ_TOOL_NAMES) {
      expect(isLowRiskBatchGrantable('windows-mcp', tool)).toBe(true);
      expect(LOW_RISK_BATCH_GRANTABLE_ACTIONS).toContain(`windows-mcp:${tool}`);
    }
    for (const tool of WINDOWS_MCP_DENY_TOOL_NAMES) {
      expect(isLowRiskBatchGrantable('windows-mcp', tool)).toBe(false);
    }
    expect(LOW_RISK_BATCH_GRANTABLE_ACTIONS.some((key) => key.includes('delete'))).toBe(false);
    expect(LOW_RISK_BATCH_GRANTABLE_ACTIONS.some((key) => key.includes('App:'))).toBe(false);
  });

  it('mcp:windows-mcp 前缀 server 同样按显式映射求值', () => {
    const result = evaluateDesktopActionPolicy({
      server: 'mcp:windows-mcp',
      toolName: 'FileSystem',
      permissionMode: 'confirm_each',
      args: { mode: 'read', path: fixture.insideFile },
      workspacePath: fixture.workspace,
      policy: BASE_POLICY,
    });
    expect(result).toMatchObject({
      decision: 'allow', binding: { server: 'mcp:windows-mcp', actionId: 'FileSystem:read' },
    });
  });
});
