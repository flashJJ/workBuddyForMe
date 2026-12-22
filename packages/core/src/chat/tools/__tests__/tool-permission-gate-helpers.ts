/**
 * v7.22：tool-permission-gate.test.ts 的共享夹具（从原测试文件抽出，保持 260 行预警线以下）。
 */
import { createDatabase } from '@wbfm/database';
import type { AgentPolicy } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../secrets/index';
import { createApprovalRegistry } from '../../../work-signal/approval-registry';
import { createPendingConfirmations } from '../../../services/task/pending-confirmations';
import { createPermissionService } from '../../../services/permission/permission-service';
import type { ServiceDeps } from '../../../services/base/deps';
import type { Tool } from '../../../tools/types';
import { createAuditService } from '../../../governance/audit';
import { gateToolPermission } from '../tool-permission-gate';

export const tool: Tool = {
  name: 'keyboard_type',
  description: '',
  parameters: { type: 'object' },
  permission: 'danger',
  run: async () => ({ ok: true, output: '', summary: '' }),
};

export function makeDeps(policy: AgentPolicy, db: ServiceDeps['db'] = createDatabase(':memory:')): ServiceDeps {
  const approvals = createApprovalRegistry();
  return {
    db,
    cipher: createWebCipher(),
    permissions: createPermissionService({ db, cipher: createWebCipher() }),
    confirmations: createPendingConfirmations(),
    approvals,
    audit: createAuditService(db),
    agentPolicy: () => policy,
  };
}

export function auditKinds(deps: ServiceDeps): string[] {
  return deps.audit!.list({ limit: 50 }).events.map((event) => event.kind);
}

export async function collect(
  deps: ServiceDeps,
  overrides: {
    toolName?: string;
    permission?: 'read' | 'write' | 'danger';
    mode?: AgentPolicy['defaultMode'];
    args?: unknown;
    argsSummary?: string;
  } = {},
) {
  const generator = gateToolPermission({
    deps,
    tool,
    toolName: overrides.toolName ?? 'keyboard_type',
    callId: 'c1',
    argsSummary: overrides.argsSummary ?? 'text=x',
    args: overrides.args ?? { text: 'x' },
    assistantId: 'a1',
    source: 'builtin',
    permission: overrides.permission ?? 'danger',
    ...(overrides.mode ? { mode: overrides.mode } : {}),
  });
  const events: unknown[] = [];
  let next = await generator.next();
  while (!next.done) {
    events.push(next.value);
    next = await generator.next();
  }
  return { result: next.value, events };
}
