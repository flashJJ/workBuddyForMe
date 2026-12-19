import { afterAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  DEFAULT_AGENT_POLICY,
  normalizeDesktopAction,
  resolveAgentPolicy,
} from '@wbfm/shared/schemas';
import { computeOperationBinding } from '../../../../governance/index';
import type { ToolGateResult } from '../../tool-gate-types';
import {
  createGateWorkspace,
  drain,
  makeDeps,
  runGate,
} from './gate-desktop-helpers';

const fs = createGateWorkspace();
afterAll(() => fs.cleanup());

describe('v7.10 Task 2：门控桌面参数策略、单源 argsHash 与审批展示元数据', () => {
  it('桌面写经 normalizeDesktopAction 规范化一次：审批/事件/ActionRequest/binding 共用 argsHash 与字段', async () => {
    const deps = makeDeps();
    const gen = runGate(deps, {
      permission: 'read',
      args: { y: 2, x: 1 },
      argsSummary: '点击坐标 (1,2)',
    });
    const first = await gen.next();
    expect(first.done).toBe(false);
    const event = first.value as { event: string; data: Record<string, unknown> };
    expect(event.event).toBe('tool_confirmation_required');
    expect(event.data).toMatchObject({
      tool: 'mouse_click',
      permission: 'read',
      argsSummary: '点击坐标 (1,2)',
      targetSummary: '目标 target-1（第 2 代 · window）',
      actionSummary: expect.stringContaining('mouse_click · mode=default · 风险 high'),
      scopeSummary: '坐标：(1, 2)',
      irreversibleHint: expect.stringContaining('不可撤回'),
    });
    expect(Date.parse(event.data.expiresAt as string)).toBe(1_700_000_000_000 + 120_000);

    const approval = deps.approvals!.list()[0]!;
    expect(approval).toMatchObject({
      tool: 'mouse_click', actionSummary: event.data.actionSummary, targetSummary: event.data.targetSummary,
      scopeSummary: event.data.scopeSummary, irreversibleHint: event.data.irreversibleHint,
      expiresAt: event.data.expiresAt,
    });
    expect(approval.bindingSummary).toContain('action=mouse_click');
    expect(approval.bindingSummary).toContain('target=target-1#2');

    const normalized = normalizeDesktopAction('mouse_click', { x: 1, y: 2 });
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    const requested = deps.audit!.list({ limit: 50 }).events.find((e) => e.kind === 'approval_requested');
    expect(requested?.binding).toMatchObject({
      tool: 'mouse_click', argsHash: normalized.argsHash, actionId: 'mouse_click', mode: 'default',
      risk: 'high', targetId: 'target-1', targetGeneration: 2,
    });

    deps.confirmations!.resolve('call-1', 'allow');
    const final = await gen.next();
    expect(final.done).toBe(true);
    const result = final.value as ToolGateResult;
    expect(result.denied).toBe(false);
    expect(result.actionRequest).toMatchObject({
      runId: 'run-1', callId: 'call-1', taskScope: 'scope-1',
      target: { targetId: 'target-1', generation: 2, source: 'window' },
      action: { actionId: 'mouse_click', mode: 'default', argsHash: normalized.argsHash, risk: 'high' },
    });
    expect(result.approvalBinding).toMatchObject({
      argsHash: normalized.argsHash, actionId: 'mouse_click', targetId: 'target-1', targetGeneration: 2,
    });
    expect(result.actionPolicyDecision).toMatchObject({
      decision: 'ask', requiresExecutionChain: true, skipsHitl: false,
    });
    expect(JSON.stringify(result)).not.toContain('ticketId');
  });

  it('审批展示摘要脱敏但绑定哈希仍基于实际 args', async () => {
    const deps = makeDeps();
    const args = { path: 'a.txt', password: 'hunter2', apiKey: 'sk-secret' };
    const gen = runGate(deps, {
      toolName: 'write_file', permission: 'write', args, argsSummary: JSON.stringify(args),
    });
    const first = await gen.next();
    const event = first.value as { event: string; data: { argsSummary?: string } };
    expect(event.event).toBe('tool_confirmation_required');
    expect(event.data.argsSummary).toContain('"password":"***"');
    expect(event.data.argsSummary).not.toContain('hunter2');
    expect(event.data.argsSummary).not.toContain('sk-secret');
    const approval = deps.approvals!.list()[0]!;
    expect(approval.argsSummary).toBe(event.data.argsSummary);
    const expectedHash = computeOperationBinding({ tool: 'write_file', args }).argsHash;
    expect(approval.bindingSummary).toContain('write_file');
    const requested = deps.audit!.list({ limit: 50 }).events.find((e) => e.kind === 'approval_requested');
    expect(requested?.binding?.argsHash).toBe(expectedHash);
    deps.confirmations!.resolve('call-1', 'deny');
    await gen.next();
  });

  it('受信任字段注入/非法参数/越界路径/未知 mode 在审批前被参数策略拒绝', async () => {
    const forged = makeDeps();
    const forgedResult = await drain(runGate(forged, {
      args: { x: 1, y: 2, ticketId: 'forged' }, argsSummary: 'x=1,y=2,ticketId=forged',
    }));
    expect(forgedResult.result.denied).toBe(true);
    expect(forgedResult.events.some((e) => e.event === 'tool_confirmation_required')).toBe(false);
    expect(forged.approvals!.list()).toHaveLength(0);
    expect(forged.audit!.list({ limit: 20 }).events.at(-1)).toMatchObject({
      kind: 'policy_denied', reasonCode: 'ARG_TRUSTED_FIELD_INJECTED',
    });

    const invalid = makeDeps();
    const invalidResult = await drain(runGate(invalid, { args: { x: 1 } }));
    expect(invalidResult.result.denied).toBe(true);
    expect(invalid.approvals!.list()).toHaveLength(0);
    expect(invalid.audit!.list({ limit: 20 }).events.at(-1)).toMatchObject({ reasonCode: 'INVALID_ARGS' });

    const browser = makeDeps(resolveAgentPolicy({
      ...DEFAULT_AGENT_POLICY,
      domains: { allow: [], deny: ['evil.example'] },
    }));
    const browserResult = await drain(runGate(browser, {
      toolName: 'browser_open', args: { url: 'https://evil.example/x' }, argsSummary: 'url=...',
    }));
    expect(browserResult.result.denied).toBe(true);
    expect(browser.audit!.list({ limit: 20 }).events.at(-1)).toMatchObject({
      kind: 'policy_denied', reasonCode: 'POLICY_DENY',
    });
    expect(browser.approvals!.list()).toHaveLength(0);

    const fsArgs = { mode: 'delete', path: join(fs.root, 'outside.txt') };
    const mcpDeps = makeDeps();
    const mcpResult = await drain(runGate(mcpDeps, {
      toolName: 'FileSystem', source: 'mcp:windows-mcp', args: fsArgs, workspacePath: fs.workspace,
      argsSummary: JSON.stringify(fsArgs), target: null,
    }));
    expect(mcpResult.result.denied).toBe(true);
    expect(mcpDeps.audit!.list({ limit: 20 }).events.at(-1)).toMatchObject({
      reasonCode: 'WORKSPACE_ESCAPE',
    });

    const modeDeps = makeDeps();
    const modeResult = await drain(runGate(modeDeps, {
      toolName: 'FileSystem', source: 'mcp:windows-mcp', args: { mode: 'READ', path: fs.workspace },
      workspacePath: fs.workspace, target: null,
    }));
    expect(modeResult.result.denied).toBe(true);
    expect(modeDeps.audit!.list({ limit: 20 }).events.at(-1)).toMatchObject({ reasonCode: 'MODE_UNKNOWN' });
  });
});
