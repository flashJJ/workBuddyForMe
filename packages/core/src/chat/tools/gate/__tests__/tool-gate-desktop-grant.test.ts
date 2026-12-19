import { afterAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  DEFAULT_AGENT_POLICY,
  normalizeDesktopAction,
} from '@wbfm/shared/schemas';
import { evaluateDesktopActionPolicy } from '../../../../governance/desktop/desktop-action-policy';
import { createTaskGrantRegistry } from '../../../../services/task/task-grants';
import {
  NOW,
  createGateWorkspace,
  drain,
  makeDeps,
  runGate,
} from './gate-desktop-helpers';

const fs = createGateWorkspace();
afterAll(() => fs.cleanup());

describe('v7.10 Task 2：ActionBinding 授权匹配与审批漂移（TR-2.1/TR-2.2/TR-2.4）', () => {
  it('旧 task grant 与持久授权/read 权限不能跳过桌面写审批；匹配 ActionBinding 才免 HITL', async () => {
    const grants = createTaskGrantRegistry({ now: () => NOW });
    const deps = makeDeps(DEFAULT_AGENT_POLICY, grants);
    grants.grant('mouse_click', 'scope-1');
    deps.permissions!.grantPermission('mouse_click', 'assistant:a1', 'allow');
    const legacy = await drain(runGate(deps, { permission: 'read', callId: 'legacy' }), (callId) => {
      deps.confirmations!.resolve(callId, 'deny');
    });
    expect(legacy.events.some((e) => e.event === 'tool_confirmation_required')).toBe(true);
    expect(legacy.result.denied).toBe(true);

    const normalized = normalizeDesktopAction('mouse_click', { x: 1, y: 2 });
    if (!normalized.ok) throw new Error('normalize failed');
    const decision = evaluateDesktopActionPolicy({
      server: 'builtin', toolName: 'mouse_click', permissionMode: 'confirm_each',
      args: normalized.normalized, argsHash: normalized.argsHash,
      target: { targetId: 'target-A', generation: 1 }, policy: DEFAULT_AGENT_POLICY,
    });
    const grantDeps = makeDeps(DEFAULT_AGENT_POLICY, grants);
    grants.grantAction({
      grantId: 'ag-1', scope: 'scope-1', server: 'builtin', toolName: 'mouse_click',
      actionId: decision.binding.actionId, mode: decision.binding.mode, risk: 'high',
      targetId: 'target-A', targetGeneration: 1, argsHash: normalized.argsHash,
      runGeneration: 1, stopEpoch: 1, issuedAt: NOW, expiresAt: NOW + 60_000,
    });
    const allowed = await drain(runGate(grantDeps, {
      callId: 'granted', target: { targetId: 'target-A', generation: 1, source: 'window' },
    }));
    expect(allowed.events.some((e) => e.event === 'tool_confirmation_required')).toBe(false);
    expect(allowed.result.denied).toBe(false);
    expect(allowed.result.actionRequest).toBeTruthy();
    expect(allowed.result.actionPolicyDecision).toMatchObject({ requiresExecutionChain: true });

    for (const mismatch of [
      { callId: 'target-b', target: { targetId: 'target-B', generation: 1, source: 'window' } },
      { callId: 'args-b', target: { targetId: 'target-A', generation: 1, source: 'window' }, args: { x: 2, y: 2 } },
      { callId: 'gen-b', target: { targetId: 'target-A', generation: 2, source: 'window' } },
      { callId: 'expired', target: { targetId: 'target-A', generation: 1, source: 'window' }, now: NOW + 60_000 },
    ]) {
      const mismatchDeps = makeDeps(DEFAULT_AGENT_POLICY, grants);
      const result = await drain(runGate(mismatchDeps, mismatch), (callId) => {
        mismatchDeps.confirmations!.resolve(callId, 'deny');
      });
      expect(result.events.some((e) => e.event === 'tool_confirmation_required'), mismatch.callId).toBe(true);
    }
  });

  it('Windows-MCP FileSystem write 的 ActionBinding 不覆盖 delete/改路径（TR-2.1）', async () => {
    const grants = createTaskGrantRegistry({ now: () => NOW });
    const targetPath = join(fs.workspace, 'new.txt');
    const args = { mode: 'write', path: targetPath };
    const decision = evaluateDesktopActionPolicy({
      server: 'mcp:windows-mcp', toolName: 'FileSystem', permissionMode: 'confirm_each',
      args, workspacePath: fs.workspace, policy: DEFAULT_AGENT_POLICY,
      target: { targetId: `file:${targetPath}`, generation: 0 },
    });
    expect(decision.decision).toBe('ask');
    grants.grantAction({
      grantId: 'fs-1', scope: 'scope-1', server: 'mcp:windows-mcp', toolName: 'FileSystem',
      actionId: decision.binding.actionId, mode: decision.binding.mode, risk: decision.risk,
      targetId: `file:${targetPath}`, targetGeneration: 0, paths: decision.binding.paths,
      argsHash: decision.binding.argsHash, runGeneration: 1, stopEpoch: 1,
      issuedAt: NOW, expiresAt: NOW + 60_000,
    });
    const allowedDeps = makeDeps(DEFAULT_AGENT_POLICY, grants);
    const allowed = await drain(runGate(allowedDeps, {
      toolName: 'FileSystem', source: 'mcp:windows-mcp', args, workspacePath: fs.workspace,
      target: { targetId: `file:${targetPath}`, generation: 0, source: 'file' },
    }));
    expect(allowed.events.some((e) => e.event === 'tool_confirmation_required')).toBe(false);
    expect(allowed.result.denied).toBe(false);

    for (const [label, badArgs] of [
      ['delete', { mode: 'delete', path: targetPath }],
      ['other-path', { mode: 'write', path: join(fs.workspace, 'other.txt') }],
    ] as const) {
      const deps = makeDeps(DEFAULT_AGENT_POLICY, grants);
      const result = await drain(runGate(deps, {
        toolName: 'FileSystem', source: 'mcp:windows-mcp', args: badArgs, workspacePath: fs.workspace,
        target: { targetId: `file:${badArgs.path}`, generation: 0, source: 'file' },
      }), (callId) => deps.confirmations!.resolve(callId, 'deny'));
      expect(result.events.some((e) => e.event === 'tool_confirmation_required'), label).toBe(true);
    }
  });

  it('审批后替换桌面 args 触发 binding_drift；重复 settlement/旧 callId 不能批准新调用', async () => {
    const deps = makeDeps();
    const mutableArgs: Record<string, unknown> = { x: 1, y: 2 };
    const gen = runGate(deps, { args: mutableArgs, callId: 'drift' });
    const first = await gen.next();
    expect((first.value as { event: string }).event).toBe('tool_confirmation_required');
    mutableArgs.x = 9;
    deps.confirmations!.resolve('drift', 'allow');
    let step = await gen.next();
    while (!step.done) step = await gen.next();
    expect((step.value as { denied: boolean }).denied).toBe(true);
    expect(deps.audit!.list({ limit: 20 }).events.some((e) => e.kind === 'binding_drift')).toBe(true);

    const two = makeDeps();
    const genA = runGate(two, { callId: 'call-a' });
    const genB = runGate(two, { callId: 'call-b' });
    expect((await genA.next()).done).toBe(false);
    expect((await genB.next()).done).toBe(false);
    expect(two.confirmations!.resolve('call-a', 'allow')).toBe(true);
    expect(two.confirmations!.resolve('call-a', 'allow')).toBe(false);
    let stepA = await genA.next();
    while (!stepA.done) stepA = await genA.next();
    expect((stepA.value as { denied: boolean }).denied).toBe(false);
    expect(two.confirmations!.resolve('call-b', 'deny')).toBe(true);
    let stepB = await genB.next();
    while (!stepB.done) stepB = await genB.next();
    expect((stepB.value as { denied: boolean }).denied).toBe(true);
  });
});
