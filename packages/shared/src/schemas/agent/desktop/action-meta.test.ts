import { describe, expect, it } from 'vitest';
import {
  DESKTOP_ACTION_META,
  DESKTOP_FLOW_BANNED_TOOLS,
  DESKTOP_READ_TOOL_NAMES,
  DESKTOP_WRITE_TOOL_NAMES,
} from './action-meta';
import {
  ACTION_POLICY_LAYERS,
  ACTION_POLICY_OUTCOMES,
  ACTION_RISKS,
  DESKTOP_ACTION_POLICY_VERSION,
  isActionRisk,
  type ActionPolicyDecision,
  type ActionRequest,
  type DesktopAction,
  type TargetBinding,
} from './action-contract';
import { FLOW_DESKTOP_CONTROL_TOOLS } from '../../flow/flow-serving';

const READ_TOOLS = [
  'screen_snapshot',
  'window_list',
  'uia_list',
  'browser_read',
  'browser_snapshot',
  'browser_observe',
] as const;
const WRITE_TOOLS = [
  'mouse_move',
  'mouse_click',
  'mouse_scroll',
  'keyboard_type',
  'keyboard_press',
  'window_focus',
  'app_launch',
  'browser_open',
  'browser_click',
  'browser_type',
  'browser_close',
] as const;
const FLOW_BANNED = [
  'screen_snapshot',
  'window_list',
  'uia_list',
  ...WRITE_TOOLS,
] as const;

describe('v7.10 Task 1：路由↔工具 permission/风险元数据单一来源（R1-4）', () => {
  it('17 工具：6 只读 read/low + 11 写 danger/high，window_focus/browser_close 冻结 danger', () => {
    const entries = Object.entries(DESKTOP_ACTION_META);
    expect(entries).toHaveLength(17);
    expect([...DESKTOP_READ_TOOL_NAMES]).toEqual([...READ_TOOLS]);
    expect([...DESKTOP_WRITE_TOOL_NAMES]).toEqual([...WRITE_TOOLS]);
    for (const name of READ_TOOLS) {
      expect(DESKTOP_ACTION_META[name]).toMatchObject({
        toolName: name,
        access: 'read',
        permission: 'read',
        risk: 'low',
      });
    }
    for (const name of WRITE_TOOLS) {
      expect(DESKTOP_ACTION_META[name]).toMatchObject({
        toolName: name,
        access: 'write',
        permission: 'danger',
        risk: 'high',
        flowBanned: true,
      });
    }
    expect(DESKTOP_ACTION_META.window_focus).toMatchObject({
      route: '/windows/focus',
      permission: 'danger',
      risk: 'high',
    });
    expect(DESKTOP_ACTION_META.browser_close).toMatchObject({
      route: '/browser/close',
      permission: 'danger',
      risk: 'high',
      flowBanned: true,
    });
  });

  it('路由唯一且与读写分类严格一致；只读 browser 观察不被 flow 禁用', () => {
    const meta = Object.values(DESKTOP_ACTION_META);
    const routes = meta.map((item) => item.route);
    expect(new Set(routes).size).toBe(routes.length);
    expect(routes.every((route) => route.startsWith('/'))).toBe(true);
    for (const item of meta) {
      expect(item.permission).toBe(item.access === 'read' ? 'read' : 'danger');
      expect(item.risk).toBe(item.access === 'read' ? 'low' : 'high');
    }
    expect(DESKTOP_ACTION_META.browser_read.flowBanned).toBe(false);
    expect(DESKTOP_ACTION_META.browser_snapshot.flowBanned).toBe(false);
    expect(DESKTOP_ACTION_META.browser_observe.flowBanned).toBe(false);
  });

  it('FLOW_DESKTOP_CONTROL_TOOLS 由 DESKTOP_FLOW_BANNED_TOOLS 派生且一致', () => {
    expect(FLOW_DESKTOP_CONTROL_TOOLS).toBe(DESKTOP_FLOW_BANNED_TOOLS);
    expect([...DESKTOP_FLOW_BANNED_TOOLS].sort()).toEqual([...FLOW_BANNED].sort());
    for (const name of WRITE_TOOLS) {
      expect(DESKTOP_FLOW_BANNED_TOOLS).toContain(name);
    }
    for (const name of ['browser_read', 'browser_snapshot', 'browser_observe']) {
      expect(DESKTOP_FLOW_BANNED_TOOLS).not.toContain(name);
    }
  });
});

describe('v7.10 Task 1：动作契约类型与常量', () => {
  it('风险/结论/层常量固定，isActionRisk 严格匹配', () => {
    expect([...ACTION_RISKS]).toEqual(['low', 'medium', 'high', 'critical']);
    expect([...ACTION_POLICY_OUTCOMES]).toEqual(['allow', 'ask', 'deny']);
    expect([...ACTION_POLICY_LAYERS]).toEqual([
      'policy',
      'mode',
      'risk',
      'path',
      'origin',
      'default',
    ]);
    expect(DESKTOP_ACTION_POLICY_VERSION).toBe('v7.10-policy-1');
    for (const risk of ACTION_RISKS) expect(isActionRisk(risk)).toBe(true);
    for (const bad of ['LOW', 'unknown', '', 1, null, undefined]) {
      expect(isActionRisk(bad)).toBe(false);
    }
  });

  it('ActionRequest/DesktopAction/TargetBinding/ActionPolicyDecision 可承载完整契约字段', () => {
    const target: TargetBinding = {
      targetId: 'target-1',
      generation: 2,
      source: 'uia',
      windowHandle: '100',
      processName: 'notepad.exe',
      elementRef: 'el-7',
    };
    const action: DesktopAction = {
      server: 'builtin',
      toolName: 'browser_open',
      actionId: 'browser_open',
      mode: 'default',
      risk: 'high',
      origin: 'https://example.com',
      argsHash: 'a'.repeat(64),
      argsSummary: '打开 https://example.com',
    };
    const request: ActionRequest = {
      runId: 'run-1',
      taskScope: 'task-1',
      callId: 'call-1',
      target,
      action,
      requestedAt: '2026-12-19T00:00:00.000Z',
      expiresAt: '2026-12-19T00:05:00.000Z',
    };
    expect(request.target.generation).toBe(2);
    expect(request.action.mode).toBe('default');
    expect(request.expiresAt > request.requestedAt).toBe(true);

    const decision: ActionPolicyDecision = {
      decision: 'allow',
      risk: 'high',
      reasonCode: 'MODE_ALLOW',
      layer: 'mode',
      policyVersion: DESKTOP_ACTION_POLICY_VERSION,
      policyHash: 'b'.repeat(64),
      binding: {
        server: 'builtin',
        toolName: 'browser_open',
        actionId: 'browser_open',
        mode: 'default',
        risk: 'high',
        origin: 'https://example.com',
        targetId: 'target-1',
        targetGeneration: 2,
        argsHash: 'a'.repeat(64),
        policyVersion: DESKTOP_ACTION_POLICY_VERSION,
        policyFingerprint: 'c'.repeat(64),
      },
      requiresExecutionChain: true,
      skipsHitl: true,
    };
    expect(decision.binding.targetGeneration).toBe(2);
    expect(decision.requiresExecutionChain).toBe(true);
    expect(decision.skipsHitl).toBe(true);
  });
});
