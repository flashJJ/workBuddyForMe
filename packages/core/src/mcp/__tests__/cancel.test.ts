import { describe, expect, it, vi } from 'vitest';
import type { McpServerConfig, McpToolInfo } from '@wbfm/shared/types';
import { buildMcpToolName } from '@wbfm/shared/schemas';
import { createDatabase, createMcpServerRepository } from '@wbfm/database';
import { MCP_CALL_TIMEOUT_MS } from '@wbfm/shared/constants';
import type { ToolContext } from '../../tools/types';
import type { StdioTransport } from '../stdio-transport';
import { McpRequestError, classifyMcpCallFailure } from '../call/result';
import { createMcpClient, type McpClient } from '../client';
import { createMcpTool } from '../mcp-tool';
import { createMcpRegistry, type McpRegistry } from '../registry';

type Responder = (method: string, params: unknown, options?: unknown) => Promise<unknown>;

function fakeTransport(requestImpl?: Responder, optionsOut?: unknown[]) {
  const requests: Array<{ method: string; params: unknown; options: unknown }> = [];
  const transport = {
    setMessageHandler: () => undefined,
    request: async (method: string, params: unknown, _timeout: number, options?: unknown) => {
      requests.push({ method, params, options });
      optionsOut?.push(options);
      if (requestImpl) return requestImpl(method, params, options);
      return { jsonrpc: '2.0', id: requests.length, result: { content: [{ type: 'text', text: 'ok' }] } };
    },
    notify: () => undefined,
    respond: () => undefined,
    respondError: () => undefined,
    isAlive: () => true,
    stop: async () => undefined,
  } as unknown as StdioTransport;
  return { transport, requests };
}

describe('v7.10 Task 5：MCP 取消与 outcome_unknown 分类（client/classify）', () => {
  it('已发出的写调用被取消/超时/断连 → outcome_unknown（不谎称已取消未执行）；只读调用可标 cancelled/failed', () => {
    const cancelled = new McpRequestError('mcp_cancelled', '服务端未确认', true);
    expect(classifyMcpCallFailure(cancelled)).toMatchObject({
      ok: false,
      isError: true,
      status: 'outcome_unknown',
      outcomeUnknown: true,
    });
    expect(classifyMcpCallFailure(cancelled).output).toContain('结果未知');
    expect(classifyMcpCallFailure(cancelled).output).not.toContain('已取消');

    for (const code of ['mcp_timeout', 'mcp_disconnected'] as const) {
      expect(classifyMcpCallFailure(new McpRequestError(code, 'reason', true)))
        .toMatchObject({ outcomeUnknown: true, status: 'outcome_unknown' });
    }
    // 只读工具：取消/超时不是副作用未知
    expect(classifyMcpCallFailure(cancelled, { sideEffecting: false }))
      .toMatchObject({ status: 'cancelled', ok: false });
    expect(classifyMcpCallFailure(new McpRequestError('mcp_timeout', 't', true), { sideEffecting: false }))
      .toMatchObject({ status: 'failed' });

    // 发出前取消/写入失败（sent=false）可证明未执行：不标 outcome_unknown
    expect(classifyMcpCallFailure(new McpRequestError('mcp_aborted', '未发送', false)))
      .toMatchObject({ status: 'cancelled', output: expect.stringContaining('未发送') });
    expect(classifyMcpCallFailure(new McpRequestError('mcp_aborted', '未发送', false)).outcomeUnknown)
      .toBeUndefined();
    expect(classifyMcpCallFailure(new McpRequestError('mcp_write_failed', '写入失败', false)))
      .toMatchObject({ status: 'failed' });
  });

  it('client.callTool 已中止信号：不发送请求直接 cancelled；进行中按 sideEffecting 分类并传 signal 给 transport', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const none = fakeTransport();
    const clientNone = createMcpClient({ transport: none.transport });
    const skipped = await clientNone.callTool('write', {}, 1000, {
      signal: preAborted.signal,
      sideEffecting: true,
    });
    expect(skipped).toMatchObject({ ok: false, status: 'cancelled' });
    expect(none.requests).toHaveLength(0);

    const seen: unknown[] = [];
    const writeTransport = fakeTransport(async () => {
      throw new McpRequestError('mcp_cancelled', '取消等待有界超时', true);
    }, seen);
    const client = createMcpClient({ transport: writeTransport.transport });
    const controller = new AbortController();
    const writeOutcome = await client.callTool('write', { a: 1 }, 1000, {
      signal: controller.signal,
      sideEffecting: true,
    });
    expect(writeOutcome).toMatchObject({
      ok: false,
      isError: true,
      status: 'outcome_unknown',
      outcomeUnknown: true,
    });
    expect(writeOutcome.output).toContain('不会自动重试');
    expect(seen[0]).toEqual({ signal: controller.signal });
    expect((writeTransport.requests[0]!.params as { name: string }).name).toBe('write');

    const readTransport = fakeTransport(async () => {
      throw new McpRequestError('mcp_cancelled', '取消等待有界超时', true);
    });
    const readOutcome = await createMcpClient({ transport: readTransport.transport })
      .callTool('read', {}, 1000, { sideEffecting: false });
    expect(readOutcome).toMatchObject({ ok: false, status: 'cancelled' });
    expect(readOutcome.outcomeUnknown).toBeUndefined();
  });
});

describe('v7.10 Task 5：MCP registry / mcp-tool 取消传播', () => {
  function serverConfig(name: string): McpServerConfig {
    return {
      id: `id-${name}`, transport: 'stdio', name, command: 'node', args: ['server.mjs'],
      env: {}, url: '', headers: {}, enabled: true,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    };
  }

  function makeFakeClient(permission: 'read' | 'write', callTool?: McpClient['callTool']): McpClient {
    return {
      initialize: vi.fn(async () => ({ protocolVersion: '2025-06-18' })),
      listTools: vi.fn(async (serverName: string): Promise<McpToolInfo[]> => [{
        serverName, name: 'do_thing', qualifiedName: buildMcpToolName(serverName, 'do_thing'),
        description: '', inputSchema: { type: 'object', properties: {} }, permission,
      }]),
      callTool: vi.fn(callTool ?? (async () => ({ ok: true, output: 'done', isError: false }))),
      handleMessage: vi.fn(),
      close: vi.fn(async () => undefined),
    };
  }

  async function setup(permission: 'read' | 'write', callTool?: McpClient['callTool']) {
    const codec = {
      encrypt: (plaintext: string) => `test-enc:${plaintext}`,
      decrypt: (ciphertext: string) =>
        ciphertext.startsWith('test-enc:') ? ciphertext.slice('test-enc:'.length) : null,
    };
    const db = createDatabase();
    const repo = createMcpServerRepository(db, { codec });
    repo.create(serverConfig('demo'));
    const client = makeFakeClient(permission, callTool);
    const registry = createMcpRegistry(db, { cipher: codec, clientFactory: () => client });
    registry.reconcile();
    await vi.waitFor(() => {
      if (registry.getServerInfos()[0]?.status !== 'connected') throw new Error('not connected');
    });
    return { registry, client, db };
  }

  it('registry：预取消不发调用；转发 signal 与按权限派生的 sideEffecting；异常归类 outcome_unknown', async () => {
    const write = await setup('write', async () => {
      throw new McpRequestError('mcp_timeout', '超时', true);
    });
    const aborted = new AbortController();
    aborted.abort();
    const skipped = await write.registry.callTool('mcp:demo:do_thing', {}, 1000, {
      signal: aborted.signal,
    });
    expect(skipped).toMatchObject({ ok: false, status: 'cancelled' });
    expect(write.client.callTool).not.toHaveBeenCalled();

    const controller = new AbortController();
    const unknown = await write.registry.callTool('mcp:demo:do_thing', { x: 1 }, 1000, {
      signal: controller.signal,
    });
    expect(unknown).toMatchObject({ ok: false, status: 'outcome_unknown', outcomeUnknown: true });
    expect(write.client.callTool).toHaveBeenCalledWith(
      'do_thing', { x: 1 }, 1000,
      expect.objectContaining({ signal: controller.signal, sideEffecting: true }),
    );
    write.db.close();

    const read = await setup('read', async () => {
      throw new McpRequestError('mcp_timeout', '超时', true);
    });
    const readTimeout = await read.registry.callTool('mcp:demo:do_thing', {}, 1000, {});
    expect(readTimeout).toMatchObject({ ok: false, status: 'failed' });
    expect(readTimeout?.outcomeUnknown).toBeUndefined();
    expect(read.client.callTool).toHaveBeenCalledWith(
      'do_thing', {}, 1000,
      expect.objectContaining({ sideEffecting: false }),
    );
    read.db.close();
  });

  it('mcp-tool：预中止不发请求；outcome_unknown 映射为结果未知摘要；透传 signal 与幂等超时', async () => {
    const info: McpToolInfo = {
      serverName: 'demo', name: 'write_file', qualifiedName: 'mcp:demo:write_file',
      description: '', inputSchema: { type: 'object', properties: {} }, permission: 'write',
    };
    const registry = { callTool: vi.fn() } as unknown as McpRegistry;
    const tool = createMcpTool(info, registry);
    expect(tool.timeoutMs).toBe(MCP_CALL_TIMEOUT_MS);

    const aborted = new AbortController();
    aborted.abort();
    const ctx: ToolContext = {
      knowledgeBaseIds: [], retrieve: async () => [], signal: aborted.signal,
    };
    const skipped = await tool.run({}, ctx);
    expect(skipped).toMatchObject({ ok: false, summary: '已取消（请求未发送）' });
    expect(registry.callTool).not.toHaveBeenCalled();

    vi.mocked(registry.callTool).mockResolvedValue({
      ok: false,
      output: 'MCP 写调用结果未知（取消等待超时；请求可能已生效，不会自动重试）。',
      status: 'outcome_unknown',
      outcomeUnknown: true,
    });
    const controller = new AbortController();
    const unknown = await tool.run({ p: 1 }, { ...ctx, signal: controller.signal });
    expect(unknown).toMatchObject({
      ok: false,
      outcomeUnknown: true,
      summary: '结果未知（可能已执行）',
    });
    expect(unknown.summary).not.toContain('已取消');
    expect(unknown.output).not.toContain('未执行');
    expect(registry.callTool).toHaveBeenCalledWith(
      'mcp:demo:write_file', { p: 1 }, MCP_CALL_TIMEOUT_MS,
      expect.objectContaining({ signal: controller.signal, sideEffecting: true }),
    );
  });
});
