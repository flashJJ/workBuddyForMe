import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import {
  __buildContainerForTest,
  __setContainerForTest,
  type ServiceContainer,
} from '@/lib/server/container';
import { POST as confirmTool } from './confirm/route';
import { GET as listPermissions } from './permissions/route';
import { DELETE as revokePermission } from './permissions/[id]/route';
import { GET as listBreakers, POST as resetBreaker } from './breakers/route';

const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

describe('工具确认与权限管理路由（v0.6 M2）', () => {
  let db: DatabaseInstance;
  let services: ServiceContainer;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-tools-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    services = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('confirm：非法 body 422（缺 callId / remember=assistant 缺 assistantId）', async () => {
    const noCallId = await confirmTool(jsonRequest({ tool: 'fetch_webpage', action: 'allow' }));
    expect(noCallId.status).toBe(422);

    const noAssistant = await confirmTool(
      jsonRequest({ callId: 'c1', tool: 'fetch_webpage', action: 'allow', remember: 'assistant' }),
    );
    expect(noAssistant.status).toBe(422);
  });

  it('confirm：callId 不存在或已超时返回 404', async () => {
    const res = await confirmTool(
      jsonRequest({ callId: 'no-such-call', tool: 'fetch_webpage', action: 'allow' }),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('NOT_FOUND');
  });

  it('confirm：resolve 挂起项成功，allow+remember=assistant 写入助手级授权', async () => {
    const pending = services.confirmations.request('call-1', undefined, undefined, {
      toolName: 'fetch_webpage',
      assistantId: 'asst-1',
    });
    const res = await confirmTool(
      jsonRequest({
        callId: 'call-1',
        tool: 'fetch_webpage',
        action: 'allow',
        remember: 'assistant',
        assistantId: 'asst-1',
      }),
    );
    expect(res.status).toBe(200);
    await expect(pending).resolves.toBe('allow');

    // 授权记录已写入
    expect(services.permissions.isAllowed('fetch_webpage', 'danger', 'assistant:asst-1')).toBe(true);
    // 其他助手不受影响
    expect(services.permissions.isAllowed('fetch_webpage', 'danger', 'assistant:asst-2')).toBe(false);
  });

  it('confirm：allow+remember=all 写入全局授权；deny 不写记录', async () => {
    const pendingAll = services.confirmations.request('call-2', undefined, undefined, {
      toolName: 'fetch_webpage',
      assistantId: 'asst-1',
    });
    const resAll = await confirmTool(
      jsonRequest({ callId: 'call-2', tool: 'fetch_webpage', action: 'allow', remember: 'all' }),
    );
    expect(resAll.status).toBe(200);
    await expect(pendingAll).resolves.toBe('allow');
    expect(services.permissions.isAllowed('fetch_webpage', 'danger', 'assistant:anyone')).toBe(true);

    const pendingDeny = services.confirmations.request('call-3');
    const resDeny = await confirmTool(
      jsonRequest({ callId: 'call-3', tool: 'other_tool', action: 'deny', remember: 'all' }),
    );
    expect(resDeny.status).toBe(200);
    await expect(pendingDeny).resolves.toBe('deny');
    expect(services.permissions.listPermissions('other_tool')).toEqual([]);
  });

  it('confirm：allow+remember=task 写入内存任务授权（不落库），缺 taskScope 422', async () => {
    const pending = services.confirmations.request('call-task', undefined, undefined, {
      toolName: 'mouse_click',
      assistantId: 'asst-1',
      taskScope: 'conv-1',
    });
    const res = await confirmTool(
      jsonRequest({
        callId: 'call-task',
        tool: 'mouse_click',
        action: 'allow',
        remember: 'task',
        taskScope: 'conv-1',
      }),
    );
    expect(res.status).toBe(200);
    await expect(pending).resolves.toBe('allow');
    // 任务级授权写入内存注册表，不写长期授权记录
    expect(services.taskGrants.isGranted('mouse_click', 'conv-1')).toBe(true);
    expect(services.taskGrants.isGranted('mouse_click', 'conv-2')).toBe(false);
    expect(services.permissions.listPermissions('mouse_click')).toEqual([]);

    const badScope = await confirmTool(
      jsonRequest({ callId: 'c-x', tool: 'mouse_click', action: 'allow', remember: 'task' }),
    );
    expect(badScope.status).toBe(422);
  });

  it('v7.70：客户端伪造工具/助手/作用域被拒且不消费挂起；缺服务端元数据不允许持久授权', async () => {
    const pending = services.confirmations.request('call-spoof', undefined, undefined, {
      toolName: 'fetch_webpage',
      assistantId: 'asst-real',
      taskScope: 'conv-real',
    });
    const wrongTool = await confirmTool(
      jsonRequest({ callId: 'call-spoof', tool: 'knowledge_search', action: 'allow', remember: 'all' }),
    );
    expect(wrongTool.status).toBe(422);
    const wrongAssistant = await confirmTool(
      jsonRequest({
        callId: 'call-spoof',
        tool: 'fetch_webpage',
        action: 'allow',
        remember: 'assistant',
        assistantId: 'asst-other',
      }),
    );
    expect(wrongAssistant.status).toBe(422);
    const wrongScope = await confirmTool(
      jsonRequest({
        callId: 'call-spoof',
        tool: 'fetch_webpage',
        action: 'allow',
        remember: 'task',
        taskScope: 'conv-other',
      }),
    );
    expect(wrongScope.status).toBe(422);
    expect(services.permissions.isAllowed('knowledge_search', 'danger', 'all')).toBe(false);
    expect(services.permissions.isAllowed('fetch_webpage', 'danger', 'assistant:asst-other')).toBe(false);
    expect(services.taskGrants.isGranted('fetch_webpage', 'conv-other')).toBe(false);
    expect(services.confirmations.resolve('call-spoof', 'deny')).toBe(true);
    await expect(pending).resolves.toBe('deny');

    const legacy = services.confirmations.request('call-legacy');
    const noMeta = await confirmTool(
      jsonRequest({ callId: 'call-legacy', tool: 'fetch_webpage', action: 'allow', remember: 'all' }),
    );
    expect(noMeta.status).toBe(422);
    expect(services.confirmations.resolve('call-legacy', 'deny')).toBe(true);
    await expect(legacy).resolves.toBe('deny');
  });

  it('permissions：GET 列表 + toolName 过滤；DELETE 撤销后 404', async () => {
    // 空列表
    const empty = await listPermissions(new Request('http://x'));
    expect((await empty.json()).data).toEqual([]);

    // 造两条记录
    services.permissions.grantPermission('fetch_webpage', 'all', 'allow');
    services.permissions.grantPermission('knowledge_search', 'assistant:a1', 'allow');

    const all = await listPermissions(new Request('http://x'));
    const rows = (await all.json()).data;
    expect(rows).toHaveLength(2);

    const filtered = await listPermissions(new Request('http://x?toolName=fetch_webpage'));
    const filteredRows = (await filtered.json()).data;
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0].toolName).toBe('fetch_webpage');

    // 撤销
    const targetId = rows[0].id;
    const removed = await revokePermission(new Request('http://x', { method: 'DELETE' }), idParams(targetId));
    expect(removed.status).toBe(200);

    const after = await listPermissions(new Request('http://x'));
    expect((await after.json()).data).toHaveLength(1);

    const again = await revokePermission(new Request('http://x', { method: 'DELETE' }), idParams(targetId));
    expect(again.status).toBe(404);
  });

  it('breakers：GET 列出熔断中工具；POST 重置后列表为空', async () => {
    // 初始为空
    const empty = await listBreakers(new Request('http://x'));
    expect((await empty.json()).data).toEqual([]);

    // 造一条熔断记录：连续 15 次失败（v7.13 默认阈值）
    for (let i = 0; i < 15; i += 1) services.breakers.recordResult('fetch_webpage', false);
    expect(services.breakers.isTripped('fetch_webpage')).toBe(true);

    const tripped = await listBreakers(new Request('http://x'));
    const rows = (await tripped.json()).data;
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('fetch_webpage');
    expect(rows[0].status).toBe('open');
    expect(rows[0].failures).toBe(15);

    // 重置
    const reset = await resetBreaker(jsonRequest({ name: 'fetch_webpage' }));
    expect(reset.status).toBe(200);
    expect((await reset.json()).data).toEqual({ name: 'fetch_webpage', ok: true });
    expect(services.breakers.isTripped('fetch_webpage')).toBe(false);

    const after = await listBreakers(new Request('http://x'));
    expect((await after.json()).data).toEqual([]);
  });

  it('breakers：POST 非法 body 422（name 缺失/空串）', async () => {
    const noName = await resetBreaker(jsonRequest({}));
    expect(noName.status).toBe(422);

    const emptyName = await resetBreaker(jsonRequest({ name: '  ' }));
    expect(emptyName.status).toBe(422);
  });

  it('breakers：POST 重置不存在的工具幂等成功（视为已重置）', async () => {
    const res = await resetBreaker(jsonRequest({ name: 'never_tripped_tool' }));
    expect(res.status).toBe(200);
    expect((await res.json()).data.ok).toBe(true);
  });
});
