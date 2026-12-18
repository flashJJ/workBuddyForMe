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
import { GET as listEvents } from '../audit/events/route';
import { POST as resolveApproval } from './[id]/resolve/route';

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function resolveRequest(id: string, body: unknown): Request {
  return new Request(`http://127.0.0.1/api/approvals/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function registerApproval(
  services: ServiceContainer,
  id: string,
  overrides: { bindingSummary?: string | null } = {},
) {
  const resolver = vi.fn();
  services.approvals.register(
    {
      id,
      source: 'flow',
      title: '工具节点授权：mouse_click',
      tool: 'mouse_click',
      permission: 'danger',
      argsSummary: '{"x":1,"secret":"TOP_SECRET_ARGS"}',
      bindingSummary: overrides.bindingSummary ?? 'binding:TOP_SECRET_BINDING',
      policyReason: 'danger_tool',
      runId: 'run-1',
      conversationId: 'conv-1',
      deepLink: '/tasks?run=run-1',
    },
    resolver,
  );
  return resolver;
}

describe('v7.10 Task 0：approvals/:id/resolve 脱敏审计（TR-0.10）', () => {
  let db: DatabaseInstance;
  let services: ServiceContainer;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-approvals-api-')));
    db = createDatabase(':memory:');
    services = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('allow：resolve 并写 approval_resolved 审计，只落哈希前缀不含原文', async () => {
    const id = 'flow:run-1:tool:node-1';
    const resolver = registerApproval(services, id);

    const res = await resolveApproval(resolveRequest(id, { action: 'allow' }), params(id));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ ok: true });
    expect(resolver).toHaveBeenCalledWith({ action: 'allow' });
    expect(services.approvals.list()).toHaveLength(0);

    const page = services.audit.list({ kind: 'approval_resolved', limit: 50 });
    expect(page.events).toHaveLength(1);
    const event = page.events[0]!;
    expect(event.kind).toBe('approval_resolved');
    expect(event.actor).toBe('user');
    expect(event.decision).toBe('allow');
    expect(event.reasonCode).toBe('APPROVALS_API_RESOLVE');
    expect(event.tool).toBe('mouse_click');
    expect(event.runId).toBe('run-1');
    expect(event.conversationId).toBe('conv-1');
    expect(event.outcome).toContain('source:approvals-api');
    expect(event.outcome).toContain(`approval:${id}`);
    expect(event.outcome).toMatch(/binding:[0-9a-f]{12}$/);
    expect(JSON.stringify(event)).not.toContain('TOP_SECRET');
  });

  it('deny：审计 decision=deny；不同绑定得到不同 binding 前缀', async () => {
    const idA = 'flow:run-1:tool:node-a';
    const idB = 'flow:run-1:tool:node-b';
    registerApproval(services, idA, { bindingSummary: 'binding:A' });
    registerApproval(services, idB, { bindingSummary: 'binding:B' });

    expect((await resolveApproval(resolveRequest(idA, { action: 'deny' }), params(idA))).status).toBe(200);
    expect((await resolveApproval(resolveRequest(idB, { action: 'allow' }), params(idB))).status).toBe(200);

    const events = services.audit.list({ kind: 'approval_resolved', limit: 50 }).events;
    expect(events).toHaveLength(2);
    // 审计列表按 seq 倒序返回：最后写入的 allow(B) 在前
    expect(events[0]!.decision).toBe('allow');
    expect(events[1]!.decision).toBe('deny');
    expect(events[0]!.actor).toBe('user');
    expect(events[1]!.actor).toBe('user');
    const prefixOf = (outcome: string | null) => outcome?.match(/binding:([0-9a-f]{12})$/)?.[1];
    const prefixA = prefixOf(events[1]!.outcome);
    const prefixB = prefixOf(events[0]!.outcome);
    expect(prefixA).toBeTruthy();
    expect(prefixB).toBeTruthy();
    expect(prefixA).not.toBe(prefixB);
  });

  it('不存在/已处理：返回 404 且不写审计；非法 body 返回 422', async () => {
    const id = 'flow:run-1:tool:node-missing';
    const missing = await resolveApproval(resolveRequest(id, { action: 'allow' }), params(id));
    expect(missing.status).toBe(404);
    expect(services.audit.list({ kind: 'approval_resolved', limit: 50 }).events).toHaveLength(0);

    const existing = 'flow:run-1:tool:node-once';
    registerApproval(services, existing);
    expect(
      (await resolveApproval(resolveRequest(existing, { action: 'allow' }), params(existing))).status,
    ).toBe(200);
    const again = await resolveApproval(
      resolveRequest(existing, { action: 'allow' }),
      params(existing),
    );
    expect(again.status).toBe(404);
    expect(services.audit.list({ kind: 'approval_resolved', limit: 50 }).events).toHaveLength(1);

    const invalid = await resolveApproval(resolveRequest(existing, { action: 'maybe' }), params(existing));
    expect(invalid.status).toBe(422);
  });

  it('新增审计 kind 可被审计 API 过滤查询', async () => {
    const id = 'flow:run-1:tool:node-filter';
    registerApproval(services, id);
    await resolveApproval(resolveRequest(id, { action: 'allow' }), params(id));

    const res = await listEvents(
      new Request('http://127.0.0.1/api/audit/events?kind=approval_resolved'),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()).data as { events: Array<{ kind: string }> };
    expect(data.events.map((event) => event.kind)).toEqual(['approval_resolved']);
  });
});
