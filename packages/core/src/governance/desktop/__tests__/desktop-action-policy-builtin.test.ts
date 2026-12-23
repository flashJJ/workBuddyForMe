import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_POLICY,
  DESKTOP_ACTION_META,
  DESKTOP_ACTION_POLICY_VERSION,
  DESKTOP_READ_TOOL_NAMES,
  DESKTOP_WRITE_TOOL_NAMES,
  FLOW_DESKTOP_CONTROL_TOOLS,
  normalizeDesktopAction,
  resolveAgentPolicy,
  type AgentPermissionMode,
  type AgentPolicy,
  type DesktopTrustedContext,
} from '@wbfm/shared/schemas';
import {
  DESKTOP_CONTROL_TOOLS,
  DESKTOP_WRITE_TOOLS,
  evaluateAgentPolicy,
  isDesktopWriteTool,
} from '../../policy';
import { evaluateDesktopActionPolicy } from '../desktop-action-policy';
import {
  LOW_RISK_BATCH_GRANTABLE_ACTIONS,
  canReuseLegacyTaskGrant,
  isLowRiskBatchGrantable,
} from '../desktop-batch-grants';

const READ_TOOLS = [
  'screen_snapshot', 'window_list', 'uia_list', 'browser_read', 'browser_snapshot', 'browser_observe',
] as const;
const WRITE_TOOLS = [
  'mouse_move', 'mouse_click', 'mouse_scroll', 'keyboard_type', 'keyboard_press',
  'window_focus', 'app_launch', 'browser_open', 'browser_click', 'browser_type', 'browser_close',
] as const;
const ALL_MODES: readonly AgentPermissionMode[] = [
  'plan_only', 'confirm_each', 'auto_edits', 'smart_approve', 'full_access',
];
const SAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  screen_snapshot: {}, window_list: {}, uia_list: {},
  browser_read: {}, browser_snapshot: {}, browser_observe: {},
  mouse_move: { x: 1, y: 2 }, mouse_click: { x: 1, y: 2 }, mouse_scroll: {},
  keyboard_type: { text: 'a' }, keyboard_press: { keys: ['enter'] },
  window_focus: { title: 'w' }, app_launch: { target: 'notepad' },
  browser_open: { url: 'https://example.com' }, browser_click: { selector: '#a' },
  browser_type: { selector: '#a', value: 'v' }, browser_close: {},
};
const BROWSER_TOOLS = [
  'browser_open', 'browser_read', 'browser_snapshot', 'browser_observe',
  'browser_click', 'browser_type', 'browser_close',
];

function policy(overrides: Partial<AgentPolicy> = {}): AgentPolicy {
  return resolveAgentPolicy({ ...DEFAULT_AGENT_POLICY, ...overrides });
}
function contextFor(tool: string): DesktopTrustedContext | undefined {
  if (!BROWSER_TOOLS.includes(tool)) return undefined;
  return tool === 'browser_open'
    ? { runId: 'run-1', policyDomains: { allow: [], deny: [] } }
    : { runId: 'run-1' };
}
function evalBuiltin(
  toolName: string,
  permissionMode: AgentPermissionMode,
  args: unknown,
  options: { policy?: AgentPolicy; origin?: string } = {},
) {
  return evaluateDesktopActionPolicy({
    server: 'builtin',
    toolName,
    permissionMode,
    args,
    ...(options.origin ? { origin: options.origin } : {}),
    policy: options.policy ?? policy(),
  });
}

describe('v7.10 Task 1 TR-1.4：路由↔工具元数据单一来源与 full_access 语义', () => {
  it('DESKTOP_WRITE_TOOLS/DESKTOP_CONTROL_TOOLS/FLOW 清单与元数据一致', () => {
    expect([...DESKTOP_WRITE_TOOL_NAMES]).toEqual([...WRITE_TOOLS]);
    expect([...DESKTOP_READ_TOOL_NAMES]).toEqual([...READ_TOOLS]);
    expect([...DESKTOP_WRITE_TOOLS]).toEqual([...DESKTOP_WRITE_TOOL_NAMES]);
    expect(DESKTOP_CONTROL_TOOLS).toBe(DESKTOP_WRITE_TOOLS);
    for (const name of WRITE_TOOLS) {
      expect(DESKTOP_ACTION_META[name]).toMatchObject({
        access: 'write', permission: 'danger', risk: 'high', flowBanned: true,
      });
      expect(isDesktopWriteTool(name)).toBe(true);
      expect(FLOW_DESKTOP_CONTROL_TOOLS).toContain(name);
      expect(LOW_RISK_BATCH_GRANTABLE_ACTIONS).not.toContain(`builtin:${name}`);
      expect(isLowRiskBatchGrantable('builtin', name)).toBe(false);
      expect(canReuseLegacyTaskGrant('builtin', name)).toBe(false);
    }
    expect(DESKTOP_ACTION_META.window_focus).toMatchObject({ permission: 'danger', risk: 'high' });
    expect(DESKTOP_ACTION_META.browser_close).toMatchObject({ permission: 'danger', risk: 'high' });
    for (const name of READ_TOOLS) {
      expect(DESKTOP_ACTION_META[name]).toMatchObject({ access: 'read', permission: 'read', risk: 'low' });
      expect(isDesktopWriteTool(name)).toBe(false);
      expect(canReuseLegacyTaskGrant('builtin', name)).toBe(true);
    }
    expect(FLOW_DESKTOP_CONTROL_TOOLS).toContain('screen_snapshot');
    expect(FLOW_DESKTOP_CONTROL_TOOLS).not.toContain('browser_read');
  });

  it('所有 17 个桌面工具经 normalizeDesktopAction 后按模式求值（读 allow / 写 full_access 仅跳 HITL）', () => {
    for (const tool of [...READ_TOOLS, ...WRITE_TOOLS]) {
      const raw = SAMPLE_ARGS[tool];
      const normalized = normalizeDesktopAction(tool, raw, contextFor(tool));
      expect(normalized.ok, `normalize ${tool}`).toBe(true);
      if (!normalized.ok) continue;
      const isWrite = (WRITE_TOOLS as readonly string[]).includes(tool);
      for (const mode of ALL_MODES) {
        const decision = evalBuiltin(tool, mode, normalized.normalized);
        expect(decision.policyVersion).toBe(DESKTOP_ACTION_POLICY_VERSION);
        expect(decision.binding).toMatchObject({
          server: 'builtin', toolName: tool, actionId: tool, mode: 'default', argsHash: normalized.argsHash,
        });
        expect(decision.policyHash).toMatch(/^[a-f0-9]{64}$/);
        if (!isWrite) {
          expect(decision, `${tool}/${mode}`).toMatchObject({ decision: 'allow', risk: 'low', reasonCode: 'MODE_ALLOW' });
          expect(decision.requiresExecutionChain).toBe(false);
          expect(decision.skipsHitl).toBe(false);
          continue;
        }
        expect(decision.risk).toBe('high');
        expect(decision.requiresExecutionChain).toBe(true);
        if (mode === 'plan_only') {
          expect(decision, `${tool}/${mode}`).toMatchObject({ decision: 'deny', reasonCode: 'MODE_DENY' });
        } else if (mode === 'full_access') {
          expect(decision, `${tool}/${mode}`).toMatchObject({ decision: 'allow', reasonCode: 'MODE_ALLOW' });
          expect(decision.skipsHitl).toBe(true);
        } else {
          expect(decision, `${tool}/${mode}`).toMatchObject({ decision: 'ask', reasonCode: 'MODE_ASK' });
          expect(decision.skipsHitl).toBe(false);
        }
      }
      expect(evalBuiltin(tool, 'bogus' as AgentPermissionMode, normalized.normalized))
        .toMatchObject({ decision: 'deny', reasonCode: 'MODE_UNKNOWN' });
    }
  });

  it('evaluateAgentPolicy 与动作策略一致：tools.allow/dangerAllow 不自动放行写工具', () => {
    const allowAll = policy({
      tools: {
        deny: [],
        allow: [...WRITE_TOOLS, '*'],
        dangerAllow: [...WRITE_TOOLS, '*'],
      },
    });
    const workspace = process.platform === 'win32' ? 'C:\\ws' : '/ws';
    const workspaceFile = process.platform === 'win32' ? 'C:\\ws\\f.txt' : '/ws/f.txt';
    for (const tool of WRITE_TOOLS) {
      for (const permission of ['read', 'write', 'danger'] as const) {
        const base = { policy: allowAll, toolName: tool, permission };
        expect(evaluateAgentPolicy({ ...base, mode: 'plan_only' }).decision).toBe('deny');
        expect(evaluateAgentPolicy({ ...base, mode: 'confirm_each' })).toMatchObject({ decision: 'ask', reasonCode: 'MODE_ASK' });
        expect(evaluateAgentPolicy({ ...base, mode: 'smart_approve' }).decision).toBe('ask');
        expect(evaluateAgentPolicy({
          ...base, mode: 'auto_edits', workspacePath: workspace, pathTargets: [workspaceFile],
        }).decision).toBe('ask');
        expect(evaluateAgentPolicy({ ...base, mode: 'full_access' }).decision).toBe('allow');
      }
    }
  });

  it('策略 tools.deny 优先于 full_access；未知工具/未知 server 默认 deny', () => {
    const denyPolicy = policy({ tools: { deny: ['window_focus', 'browser_*'], allow: [], dangerAllow: ['*'] } });
    expect(evalBuiltin('window_focus', 'full_access', SAMPLE_ARGS.window_focus, { policy: denyPolicy }))
      .toMatchObject({ decision: 'deny', reasonCode: 'POLICY_DENY', layer: 'policy', matchedRule: 'tool:window_focus' });
    expect(evalBuiltin('browser_open', 'full_access', {
      url: 'https://example.com', runId: 'r', allowDomains: [], denyDomains: [],
    }, { policy: denyPolicy })).toMatchObject({ decision: 'deny', reasonCode: 'POLICY_DENY' });
    expect(evalBuiltin('mouse_moved', 'full_access', { x: 1 }))
      .toMatchObject({ decision: 'deny', reasonCode: 'UNKNOWN_TOOL', layer: 'default' });
    expect(evaluateDesktopActionPolicy({
      server: 'unknown-server', toolName: 'mouse_click', permissionMode: 'full_access',
      args: { x: 1 }, policy: policy(),
    })).toMatchObject({ decision: 'deny', reasonCode: 'UNKNOWN_SERVER', layer: 'default' });
  });

  it('内置受信任字段注入/摘要漂移被拒绝；browser trustedContext 字段可进入策略', () => {
    expect(evalBuiltin('mouse_click', 'full_access', { x: 1, y: 2, ticketId: 'forged' }))
      .toMatchObject({ decision: 'deny', reasonCode: 'TRUSTED_FIELD_INJECTED' });
    expect(evalBuiltin('window_focus', 'full_access', { title: 'w', runId: 'forged' }))
      .toMatchObject({ decision: 'deny', reasonCode: 'TRUSTED_FIELD_INJECTED' });
    expect(evalBuiltin('browser_read', 'confirm_each', { runId: 'run-1' }))
      .toMatchObject({ decision: 'allow', reasonCode: 'MODE_ALLOW' });
    const openArgs = { url: 'https://example.com', runId: 'run-1', allowDomains: [], denyDomains: [], ticketId: 'x' };
    expect(evalBuiltin('browser_open', 'confirm_each', openArgs))
      .toMatchObject({ decision: 'deny', reasonCode: 'TRUSTED_FIELD_INJECTED' });
    expect(evaluateDesktopActionPolicy({
      server: 'builtin', toolName: 'mouse_click', permissionMode: 'ask' as AgentPermissionMode,
      args: { x: 1, y: 2 }, argsHash: 'f'.repeat(64), policy: policy(),
    })).toMatchObject({ decision: 'deny', reasonCode: 'ARGS_HASH_MISMATCH' });
  });
});
