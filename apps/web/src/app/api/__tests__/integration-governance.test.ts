import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import {
  __buildContainerForTest,
  __setContainerForTest,
  type ServiceContainer,
} from '@/lib/server/container';
import { GET as listApprovals } from '../approvals/route';
import { POST as resolveApproval } from '../approvals/[id]/resolve/route';
import { GET as listAuditEvents } from '../audit/events/route';
import { GET as listPermissions } from '../tools/permissions/route';
import { DELETE as revokePermission } from '../tools/permissions/[id]/route';

/**
 * ENG-04 API 级集成：审批收件箱（列表/一次性 resolve/脱敏审计）与工具权限治理
 * （授权列表/按工具过滤/撤销/重复撤销 404/isAllowed 翻转），全部走真实路由 + 容器 + 内存库。
 */
const params = (id: string) => ({ params: Promise.resolve({ id }) });

function postRequest(body: unknown): Request {
  return new Request('http://127.0.0.1/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function payload<T>(response: Response): Promise<T> {
  return ((await response.json()) as { data: T }).data;
}

interface ApprovalItem {
  id: string;
  source: string;
  title: string;
  tool: string | null;
  argsSummary: string | null;
  policyReason: string | null;
  runId: string | null;
  deepLink: string;
}

interface PermissionItem {
  id: string;
  toolName: string;
  scope: string;
  action: 'allow' | 'deny';
}

describe('API 级集成：审批收件箱与工具权限治理', () => {
  let db: DatabaseInstance;
  let services: ServiceContainer;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-int-gov-')));
    db = createDatabase(':memory:');
    services = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  function registerApproval(
    id: string,
    overrides: { source?: 'tool' | 'flow'; title?: string; tool?: string; argsSummary?: string } = {},
  ) {
    const resolver = vi.fn();
    services.approvals.register(
      {
        id,
        source: overrides.source ?? 'flow',
        title: overrides.title ?? '工具节点授权：shell_exec',
        tool: overrides.tool ?? 'shell_exec',
        permission: 'danger',
        argsSummary: overrides.argsSummary ?? '{"cmd":"rm -rf /tmp/demo","secret":"TOP_SECRET_ARGS"}',
        bindingSummary: 'binding:TOP_SECRET_BINDING',
        policyReason: 'danger_tool',
        runId: 'run-int-1',
        conversationId: 'conv-int-1',
        deepLink: '/tasks?run=run-int-1',
      },
      resolver,
    );
    return resolver;
  }

  it('审批收件箱全链路：GET 列表 → resolve allow → 列表出箱 → 审计 API 可查且脱敏', async () => {
    const first = 'flow:run-int-1:tool:node-1';
    const second = 'tool:run-int-1:mouse_click';
    const resolver = registerApproval(first);
    registerApproval(second, {
      source: 'tool',
      title: '桌面操作授权：mouse_click',
      tool: 'mouse_click',
      argsSummary: '{"x":1}',
    });

    const listed = await listApprovals(new Request('http://127.0.0.1/api/approvals'));
    expect(listed.status).toBe(200);
    const inbox = await payload<{ approvals: ApprovalItem[] }>(listed);
    expect(inbox.approvals.map((item) => item.id)).toEqual([first, second]);
    expect(inbox.approvals[0]).toMatchObject({
      source: 'flow',
      title: '工具节点授权：shell_exec',
      tool: 'shell_exec',
      policyReason: 'danger_tool',
      runId: 'run-int-1',
      deepLink: '/tasks?run=run-int-1',
    });

    const resolved = await resolveApproval(postRequest({ action: 'allow' }), params(first));
    expect(resolved.status).toBe(200);
    expect(await payload<{ ok: boolean }>(resolved)).toEqual({ ok: true });
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith({ action: 'allow' });

    const after = await payload<{ approvals: ApprovalItem[] }>(
      await listApprovals(new Request('http://127.0.0.1/api/approvals')),
    );
    expect(after.approvals.map((item) => item.id)).toEqual([second]);

    const auditResponse = await listAuditEvents(
      new Request('http://127.0.0.1/api/audit/events?kind=approval_resolved'),
    );
    expect(auditResponse.status).toBe(200);
    const audit = await payload<{
      events: Array<{
        kind: string;
        actor: string;
        decision: string;
        tool: string;
        reasonCode: string;
        outcome: string;
      }>;
    }>(auditResponse);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]).toMatchObject({
      kind: 'approval_resolved',
      actor: 'user',
      decision: 'allow',
      tool: 'shell_exec',
      reasonCode: 'APPROVALS_API_RESOLVE',
    });
    expect(audit.events[0]!.outcome).toContain('source:approvals-api');
    expect(audit.events[0]!.outcome).toContain(`approval:${first}`);
    expect(audit.events[0]!.outcome).toMatch(/binding:[0-9a-f]{12}$/);
    expect(JSON.stringify(audit)).not.toContain('TOP_SECRET');
  });

  it('审批一次性与非法动作：deny 写审计；重复/不存在 resolve 404；非法 action 422 且挂起项保留', async () => {
    const denied = 'flow:run-int-1:tool:node-deny';
    const pending = 'flow:run-int-1:tool:node-pending';
    const denyResolver = registerApproval(denied);
    registerApproval(pending);

    const resolved = await resolveApproval(postRequest({ action: 'deny' }), params(denied));
    expect(resolved.status).toBe(200);
    expect(denyResolver).toHaveBeenCalledWith({ action: 'deny' });

    const again = await resolveApproval(postRequest({ action: 'allow' }), params(denied));
    expect(again.status).toBe(404);
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');

    const missing = await resolveApproval(
      postRequest({ action: 'allow' }),
      params('flow:run-int-1:tool:node-missing'),
    );
    expect(missing.status).toBe(404);

    const invalid = await resolveApproval(postRequest({ action: 'maybe' }), params(pending));
    expect(invalid.status).toBe(422);
    expect(((await invalid.json()) as { error: { code: string } }).error.code).toBe(
      'VALIDATION_ERROR',
    );
    const empty = await resolveApproval(postRequest({}), params(pending));
    expect(empty.status).toBe(422);

    const remaining = await payload<{ approvals: ApprovalItem[] }>(
      await listApprovals(new Request('http://127.0.0.1/api/approvals')),
    );
    expect(remaining.approvals.map((item) => item.id)).toEqual([pending]);
    const audit = await payload<{ events: Array<{ decision: string }> }>(
      await listAuditEvents(
        new Request('http://127.0.0.1/api/audit/events?kind=approval_resolved'),
      ),
    );
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]!.decision).toBe('deny');
  });

  it('工具权限治理：列表/按工具过滤 → 撤销后 isAllowed 翻转 → 重复撤销与未知 id 返回 404', async () => {
    const allow = services.permissions.grantPermission('shell_exec', 'all', 'allow');
    const deny = services.permissions.grantPermission('mouse_click', 'all', 'deny');
    const scoped = services.permissions.grantPermission('write_file', 'assistant:foo', 'allow');
    expect(services.permissions.isAllowed('shell_exec', 'danger', 'assistant:foo')).toBe(true);
    expect(services.permissions.isAllowed('mouse_click', 'danger', 'assistant:foo')).toBe(false);
    expect(services.permissions.isAllowed('write_file', 'write', 'assistant:foo')).toBe(true);
    expect(services.permissions.isAllowed('write_file', 'write', 'assistant:bar')).toBe(false);
    expect(services.permissions.isAllowed('write_file', 'read', 'assistant:bar')).toBe(true);

    const all = await payload<PermissionItem[]>(
      await listPermissions(new Request('http://127.0.0.1/api/tools/permissions')),
    );
    expect(all.map((item) => item.toolName).sort()).toEqual(['mouse_click', 'shell_exec', 'write_file']);
    const filtered = await payload<PermissionItem[]>(
      await listPermissions(
        new Request('http://127.0.0.1/api/tools/permissions?toolName=shell_exec'),
      ),
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0]).toMatchObject({ id: allow.id, action: 'allow', scope: 'all' });
    const none = await payload<PermissionItem[]>(
      await listPermissions(
        new Request('http://127.0.0.1/api/tools/permissions?toolName=not_a_tool'),
      ),
    );
    expect(none).toEqual([]);

    // 同工具同 scope 再次 grant：原地改 action，不新增记录
    services.permissions.grantPermission('mouse_click', 'all', 'allow');
    expect(services.permissions.isAllowed('mouse_click', 'danger', 'assistant:foo')).toBe(true);
    const afterUpdate = await payload<PermissionItem[]>(
      await listPermissions(new Request('http://127.0.0.1/api/tools/permissions')),
    );
    expect(afterUpdate).toHaveLength(3);
    expect(afterUpdate.find((item) => item.id === deny.id)?.action).toBe('allow');

    const revoked = await revokePermission(
      new Request('http://127.0.0.1/x', { method: 'DELETE' }),
      params(allow.id),
    );
    expect(revoked.status).toBe(200);
    expect(await payload<{ id: string }>(revoked)).toEqual({ id: allow.id });
    expect(services.permissions.isAllowed('shell_exec', 'danger', 'assistant:foo')).toBe(false);
    const afterRevoke = await payload<PermissionItem[]>(
      await listPermissions(new Request('http://127.0.0.1/api/tools/permissions')),
    );
    expect(afterRevoke.map((item) => item.id)).toEqual(
      expect.arrayContaining([deny.id, scoped.id]),
    );
    expect(afterRevoke.map((item) => item.id)).not.toContain(allow.id);

    const again = await revokePermission(
      new Request('http://127.0.0.1/x', { method: 'DELETE' }),
      params(allow.id),
    );
    expect(again.status).toBe(404);
    const unknown = await revokePermission(
      new Request('http://127.0.0.1/x', { method: 'DELETE' }),
      params('00000000-0000-0000-0000-000000000000'),
    );
    expect(unknown.status).toBe(404);
  });
});
