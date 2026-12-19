import { describe, expect, it } from 'vitest';
import { createDatabase } from '@wbfm/database';
import {
  DEFAULT_AGENT_POLICY,
  resolveAgentPolicy,
  type AgentPermissionMode,
  type AgentPolicy,
} from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../../secrets/index';
import { createPermissionService } from '../../../../services/permission/permission-service';
import { createApprovalRegistry } from '../../../../work-signal/approval-registry';
import { createPendingConfirmations } from '../../../../services/task/pending-confirmations';
import { createTaskGrantRegistry } from '../../../../services/task/task-grants';
import { createAuditService } from '../../../../governance/audit';
import type { ServiceDeps } from '../../../../services/base/deps';
import type { Tool } from '../../../../tools/types';
import { gateToolPermission } from '../../tool-permission-gate';

function makeDeps(policy: AgentPolicy): ServiceDeps {
  const db = createDatabase(':memory:');
  return {
    db,
    cipher: createWebCipher(),
    permissions: createPermissionService({ db, cipher: createWebCipher() }),
    confirmations: createPendingConfirmations(),
    approvals: createApprovalRegistry(),
    audit: createAuditService(db),
    taskGrants: createTaskGrantRegistry(),
    agentPolicy: () => policy,
  };
}

const KEY_CASES: Array<{ tool: string; args: Record<string, unknown> }> = [
  { tool: 'window_focus', args: { title: 'notepad' } },
  { tool: 'browser_open', args: { url: 'https://example.com/a' } },
  { tool: 'browser_click', args: { selector: '#ok' } },
  { tool: 'browser_type', args: { selector: '#ok', value: 'v' } },
  { tool: 'browser_close', args: {} },
];

async function run(
  deps: ServiceDeps,
  toolName: string,
  args: Record<string, unknown>,
  mode: AgentPermissionMode,
  permission: Tool['permission'] = 'read',
) {
  const tool: Tool = {
    name: toolName,
    description: '',
    parameters: { type: 'object' },
    permission,
    run: async () => ({ ok: true, output: '', summary: '' }),
  };
  const gen = gateToolPermission({
    deps,
    tool,
    toolName,
    callId: `call-${toolName}-${mode}-${permission}`,
    argsSummary: JSON.stringify(args),
    args,
    assistantId: 'a1',
    source: 'builtin',
    permission,
    mode,
    runId: 'run-1',
    taskScope: 'scope-1',
    approvalContext: { runId: 'run-1', conversationId: 'conv-1', deepLink: '/approvals' },
    target: { targetId: 'target-1', generation: 1, source: 'uia' },
    now: () => 1_700_000_000_000,
  });
  const events: Array<{ event: string; data: Record<string, unknown> }> = [];
  let step = await gen.next();
  while (!step.done) {
    const value = step.value as { event: string; data: Record<string, unknown> };
    events.push(value);
    if (value.event === 'tool_confirmation_required') {
      deps.confirmations!.resolve(value.data.callId as string, 'deny');
    }
    step = await gen.next();
  }
  return { events, result: step.value as { denied: boolean } & Record<string, unknown> };
}

describe('v7.10 Task 2 TR-2.6：桌面写模式矩阵与只读工具不受影响', () => {
  const allowAllTools = resolveAgentPolicy({
    ...DEFAULT_AGENT_POLICY,
    tools: { deny: [], allow: ['*', 'window_focus', 'browser_*'], dangerAllow: ['*'] },
  });

  it('五个关键写工具在 confirm_each/auto_edits/smart_approve 下即使 read 权限+allow/dangerAllow+旧 grant 仍 HITL', async () => {
    for (const item of KEY_CASES) {
      for (const mode of ['confirm_each', 'auto_edits', 'smart_approve'] as const) {
        const deps = makeDeps(allowAllTools);
        deps.taskGrants!.grant(item.tool, 'scope-1');
        const { events } = await run(deps, item.tool, item.args, mode, 'read');
        expect(events.some((e) => e.event === 'tool_confirmation_required'), `${item.tool}/${mode}`).toBe(true);
      }
    }
  });

  it('plan_only 一律拒绝；full_access 仅模式 allow 并保留 requiresExecutionChain', async () => {
    for (const item of KEY_CASES) {
      const planDeps = makeDeps(allowAllTools);
      const plan = await run(planDeps, item.tool, item.args, 'plan_only', 'read');
      expect(plan.result.denied, `${item.tool}/plan_only`).toBe(true);
      expect(plan.events.some((e) => e.event === 'tool_confirmation_required')).toBe(false);
      expect(planDeps.approvals!.list()).toHaveLength(0);

      const fullDeps = makeDeps(allowAllTools);
      const full = await run(fullDeps, item.tool, item.args, 'full_access', 'read');
      expect(full.result.denied, `${item.tool}/full_access`).toBe(false);
      expect(full.events.some((e) => e.event === 'tool_confirmation_required')).toBe(false);
      expect(full.result.actionRequest).toBeTruthy();
      expect(full.result.actionPolicyDecision).toMatchObject({
        decision: 'allow', requiresExecutionChain: true, skipsHitl: true,
      });
      const requested = fullDeps.audit!.list({ limit: 10 }).events;
      expect(requested.some((e) => e.kind === 'approval_requested')).toBe(false);
    }
  });

  it('只读 browser_read/browser_snapshot/browser_observe 保持直接 allow，不受写策略与旧 grant 影响', async () => {
    for (const tool of ['browser_read', 'browser_snapshot', 'browser_observe'] as const) {
      for (const mode of ['plan_only', 'confirm_each', 'full_access'] as const) {
        const deps = makeDeps(allowAllTools);
        const result = await run(deps, tool, {}, mode, 'read');
        expect(result.result.denied, `${tool}/${mode}`).toBe(false);
        expect(result.events.some((e) => e.event === 'tool_confirmation_required')).toBe(false);
        expect(result.result.actionRequest).toBeUndefined();
        expect(deps.approvals!.list()).toHaveLength(0);
      }
    }
  });
});
