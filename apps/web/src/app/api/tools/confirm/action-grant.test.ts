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
import { POST as confirmTool } from './route';

const jsonRequest = (body: unknown) =>
  new Request('http://127.0.0.1/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('v7.10 Task 2：工具确认端点 ActionBinding 任务授权', () => {
  let db: DatabaseInstance;
  let services: ServiceContainer;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-confirm-grant-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    services = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('桌面动作 remember=task 写入精确 ActionBinding grant，不写旧工具名授权', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const pending = services.confirmations.request('call-task-action', undefined, undefined, {
      actionRequest: {
        runId: 'run-1',
        callId: 'call-task-action',
        taskScope: 'conv-meta',
        target: { targetId: 'target-1', generation: 2, source: 'window' },
        action: {
          server: 'builtin',
          toolName: 'mouse_click',
          actionId: 'mouse_click',
          mode: 'default',
          risk: 'high',
          argsHash: 'a'.repeat(64),
          argsSummary: 'x=1',
        },
        requestedAt: new Date().toISOString(),
        expiresAt,
        policyVersion: 'v7.10-policy-1',
        policyHash: 'b'.repeat(64),
      },
      runGeneration: 1,
      stopEpoch: 2,
    });
    const res = await confirmTool(
      jsonRequest({
        callId: 'call-task-action',
        tool: 'mouse_click',
        action: 'allow',
        remember: 'task',
        taskScope: 'conv-meta',
      }),
    );
    expect(res.status).toBe(200);
    await expect(pending).resolves.toBe('allow');
    expect(services.taskGrants.isGranted('mouse_click', 'conv-meta')).toBe(false);
    expect(services.taskGrants.listActionGrants('conv-meta')).toMatchObject([
      {
        scope: 'conv-meta',
        server: 'builtin',
        toolName: 'mouse_click',
        actionId: 'mouse_click',
        mode: 'default',
        risk: 'high',
        targetId: 'target-1',
        targetGeneration: 2,
        argsHash: 'a'.repeat(64),
        runGeneration: 1,
        stopEpoch: 2,
      },
    ]);
  });

  it('挂起上下文工具名与确认请求不一致 → 422 且不消费挂起/不写入任何任务授权', async () => {
    const pending = services.confirmations.request('call-mismatch', undefined, undefined, {
      actionRequest: {
        runId: 'run-1',
        callId: 'call-mismatch',
        target: { targetId: 'target-1', generation: 1, source: 'window' },
        action: {
          server: 'builtin', toolName: 'mouse_click', actionId: 'mouse_click', mode: 'default',
          risk: 'high', argsHash: 'a'.repeat(64),
        },
        requestedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        policyHash: 'b'.repeat(64),
      },
    });
    const res = await confirmTool(
      jsonRequest({
        callId: 'call-mismatch',
        tool: 'window_focus',
        action: 'allow',
        remember: 'task',
        taskScope: 'conv-mismatch',
      }),
    );
    expect(res.status).toBe(422);
    expect(services.taskGrants.isGranted('mouse_click', 'conv-mismatch')).toBe(false);
    expect(services.taskGrants.isGranted('window_focus', 'conv-mismatch')).toBe(false);
    expect(services.taskGrants.listActionGrants('conv-mismatch')).toEqual([]);
    // 挂起项未被消费：仍可由服务端已知工具名正常拒绝
    expect(services.confirmations.resolve('call-mismatch', 'deny')).toBe(true);
    await expect(pending).resolves.toBe('deny');
  });

  it('v7.70：同 callId 不同会话挂起按 conversationId 独立消费', async () => {
    const first = services.confirmations.request('call-dup', undefined, undefined, {
      toolName: 'fetch_webpage',
      assistantId: 'asst-1',
      conversationId: 'conv-a',
    });
    const second = services.confirmations.request('call-dup', undefined, undefined, {
      toolName: 'fetch_webpage',
      assistantId: 'asst-1',
      conversationId: 'conv-b',
    });
    const res = await confirmTool(
      jsonRequest({ callId: 'call-dup', tool: 'fetch_webpage', action: 'allow', conversationId: 'conv-b' }),
    );
    expect(res.status).toBe(200);
    await expect(second).resolves.toBe('allow');
    expect(services.confirmations.resolve('call-dup', 'deny', 'conv-a')).toBe(true);
    await expect(first).resolves.toBe('deny');
  });

  it('v7.10 P2-3：客户端 taskScope 与服务端挂起元数据不一致 → 422 且不消费挂起/不写授权', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const pending = services.confirmations.request('call-scope-mismatch', undefined, undefined, {
      actionRequest: {
        runId: 'run-1',
        callId: 'call-scope-mismatch',
        target: { targetId: 'target-1', generation: 1, source: 'window' },
        action: {
          server: 'builtin', toolName: 'mouse_click', actionId: 'mouse_click', mode: 'default',
          risk: 'high', argsHash: 'a'.repeat(64),
        },
        requestedAt: new Date().toISOString(),
        expiresAt,
        policyHash: 'b'.repeat(64),
      },
    });
    const rejected = await confirmTool(
      jsonRequest({
        callId: 'call-scope-mismatch',
        tool: 'mouse_click',
        action: 'allow',
        remember: 'task',
        taskScope: 'conv-other',
      }),
    );
    expect(rejected.status).toBe(422);
    expect(services.taskGrants.listActionGrants('conv-other')).toEqual([]);
    expect(services.taskGrants.listActionGrants('run-1')).toEqual([]);

    // 挂起项未被消费：使用服务端作用域（runId）仍可完成审批并写入精确授权
    const accepted = await confirmTool(
      jsonRequest({
        callId: 'call-scope-mismatch',
        tool: 'mouse_click',
        action: 'allow',
        remember: 'task',
        taskScope: 'run-1',
      }),
    );
    expect(accepted.status).toBe(200);
    await expect(pending).resolves.toBe('allow');
    expect(services.taskGrants.listActionGrants('run-1')).toMatchObject([
      { scope: 'run-1', toolName: 'mouse_click', targetId: 'target-1', targetGeneration: 1 },
    ]);
    expect(services.taskGrants.listActionGrants('conv-other')).toEqual([]);
  });
});
