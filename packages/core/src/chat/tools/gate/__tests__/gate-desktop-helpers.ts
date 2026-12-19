import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '@wbfm/database';
import { DEFAULT_AGENT_POLICY, type AgentPolicy } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../../secrets/index';
import { createPermissionService } from '../../../../services/permission/permission-service';
import { createApprovalRegistry } from '../../../../work-signal/approval-registry';
import { createPendingConfirmations } from '../../../../services/task/pending-confirmations';
import type { TaskGrantRegistry } from '../../../../services/task/task-grants';
import { createAuditService } from '../../../../governance/audit';
import type { ServiceDeps } from '../../../../services/base/deps';
import type { Tool } from '../../../../tools/types';
import type { ToolGateResult } from '../../tool-gate-types';
import { gateToolPermission } from '../../tool-permission-gate';

export const NOW = 1_700_000_000_000;

export function createGateWorkspace() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wbfm-gate-fs-')));
  const workspace = join(root, 'ws');
  mkdirSync(workspace, { recursive: true });
  return { root, workspace, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export function makeDeps(
  policy: AgentPolicy = DEFAULT_AGENT_POLICY,
  taskGrants?: TaskGrantRegistry,
): ServiceDeps {
  const db = createDatabase(':memory:');
  return {
    db,
    cipher: createWebCipher(),
    permissions: createPermissionService({ db, cipher: createWebCipher() }),
    confirmations: createPendingConfirmations(),
    approvals: createApprovalRegistry(),
    audit: createAuditService(db),
    agentPolicy: () => policy,
    ...(taskGrants ? { taskGrants } : {}),
  };
}

export function toolFor(name: string, permission: Tool['permission'] = 'danger'): Tool {
  return {
    name,
    description: '',
    parameters: { type: 'object' },
    permission,
    run: async () => ({ ok: true, output: '', summary: '' }),
  };
}

export interface GateOverrides {
  toolName?: string;
  permission?: Tool['permission'];
  args?: unknown;
  argsSummary?: string;
  source?: string;
  mode?: AgentPolicy['defaultMode'];
  policy?: AgentPolicy;
  target?: { targetId: string; generation: number; source?: string } | null;
  origin?: string;
  taskScope?: string;
  runId?: string;
  callId?: string;
  now?: number;
  workspacePath?: string;
}

export function runGate(deps: ServiceDeps, overrides: GateOverrides = {}) {
  const toolName = overrides.toolName ?? 'mouse_click';
  return gateToolPermission({
    deps,
    tool: toolFor(toolName, overrides.permission ?? 'danger'),
    toolName,
    callId: overrides.callId ?? 'call-1',
    argsSummary: overrides.argsSummary ?? 'x=1,y=2',
    args: overrides.args ?? { x: 1, y: 2 },
    assistantId: 'a1',
    source: overrides.source ?? 'builtin',
    permission: overrides.permission ?? 'danger',
    mode: overrides.mode ?? 'confirm_each',
    runId: overrides.runId ?? 'run-1',
    taskScope: overrides.taskScope ?? 'scope-1',
    runGeneration: 1,
    stopEpoch: 1,
    approvalContext: { runId: 'run-1', conversationId: 'conv-1', deepLink: '/approvals' },
    target: overrides.target === undefined
      ? { targetId: 'target-1', generation: 2, source: 'window' }
      : overrides.target,
    ...(overrides.origin !== undefined ? { origin: overrides.origin } : {}),
    ...(overrides.workspacePath !== undefined ? { workspacePath: overrides.workspacePath } : {}),
    ...(overrides.policy ? { policy: overrides.policy } : {}),
    now: () => overrides.now ?? NOW,
  });
}

export async function drain(
  gen: AsyncGenerator<unknown, ToolGateResult>,
  resolve?: (callId: string) => void,
) {
  const events: Array<{ event: string; data: Record<string, unknown> }> = [];
  let step = await gen.next();
  while (!step.done) {
    const value = step.value as { event: string; data: Record<string, unknown> };
    events.push(value);
    if (value.event === 'tool_confirmation_required' && resolve) {
      resolve(value.data.callId as string);
    }
    step = await gen.next();
  }
  return { events, result: step.value };
}
