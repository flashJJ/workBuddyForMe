import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMcpClient, type McpClient } from '../client';
import { spawnStdioTransport } from '../stdio-transport';

/**
 * v7.10 Task 7：第二个真实外部 MCP 服务器（@modelcontextprotocol/server-memory@2.2.4）矩阵补证。
 * 使用隔离 MEMORY_FILE_PATH，不读写用户真实记忆文件；覆盖真实读写/注解映射、预中止零调用、
 * 写超时 outcome_unknown 与进程断开后快速失败。
 */
const require = createRequire(import.meta.url);
const SERVER_PATH = require.resolve('@modelcontextprotocol/server-memory/dist/index.js');

const clients: McpClient[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.close().catch(() => undefined);
  }
});

async function realMemoryClient(graphPath: string): Promise<{
  client: McpClient;
  transport: ReturnType<typeof spawnStdioTransport>;
}> {
  const transport = spawnStdioTransport({
    command: process.execPath,
    args: [SERVER_PATH],
    env: { MEMORY_FILE_PATH: graphPath },
    cancelGraceMs: 100,
  });
  const client = createMcpClient({ transport });
  transport.setMessageHandler((message) => client.handleMessage(message));
  await client.initialize();
  clients.push(client);
  return { client, transport };
}

function graphText(graphPath: string): string {
  return existsSync(graphPath) ? readFileSync(graphPath, 'utf8') : '';
}

describe('v7.10 Task 7：真实外部 MCP 服务器取消/副作用矩阵（server-memory）', () => {
  it('工具发现与真实读写成功；注解映射 read/write/danger；预中止写零请求、实体不创建', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wbfm-mcp-memory-'));
    const graphPath = path.join(dir, 'memory.jsonl');
    const { client } = await realMemoryClient(graphPath);
    const tools = await client.listTools('external-memory');
    const names = tools.map((tool) => tool.name);
    expect(names).toContain('create_entities');
    expect(names).toContain('read_graph');
    expect(names).toContain('delete_entities');
    expect(tools.find((tool) => tool.name === 'read_graph')?.permission).toBe('read');
    // server-memory 对 create_entities 声明非只读、非破坏性 → write；delete_entities 声明 destructiveHint → danger
    expect(tools.find((tool) => tool.name === 'create_entities')?.permission).toBe('write');
    expect(tools.find((tool) => tool.name === 'delete_entities')?.permission).toBe('danger');

    const created = await client.callTool(
      'create_entities',
      {
        entities: [{
          name: 'v710-real-entity',
          entityType: 'test',
          observations: ['v710-real-mcp-memory'],
        }],
      },
      5000,
      { sideEffecting: true },
    );
    expect(created).toMatchObject({ ok: true, isError: false });
    expect(graphText(graphPath)).toContain('v710-real-mcp-memory');

    const graph = await client.callTool('read_graph', {}, 5000, { sideEffecting: false });
    expect(graph).toMatchObject({ ok: true, isError: false });
    expect(graph.output).toContain('v710-real-entity');

    const aborted = new AbortController();
    aborted.abort();
    const skipped = await client.callTool(
      'create_entities',
      {
        entities: [{
          name: 'v710-never-entity',
          entityType: 'test',
          observations: ['must-not-exist'],
        }],
      },
      5000,
      { signal: aborted.signal, sideEffecting: true },
    );
    expect(skipped).toMatchObject({ ok: false, status: 'cancelled' });
    expect(skipped.outcomeUnknown).toBeUndefined();
    expect(graphText(graphPath)).not.toContain('v710-never-entity');
  }, 30_000);

  it('真实写调用超时 → outcome_unknown（不谎称未执行）；只读超时不标 outcome_unknown', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wbfm-mcp-memory-timeout-'));
    const graphPath = path.join(dir, 'memory.jsonl');
    const { client } = await realMemoryClient(graphPath);
    const tools = await client.listTools('external-memory');
    expect(tools.some((tool) => tool.name === 'create_entities')).toBe(true);

    const startedAt = Date.now();
    // 4MB observation 让真实服务器解析/序列化超过 5ms 超时阈值，稳定触发写超时分类
    const outcome = await client.callTool(
      'create_entities',
      {
        entities: [{
          name: 'v710-timeout-entity',
          entityType: 'test',
          observations: ['x'.repeat(4_000_000)],
        }],
      },
      5,
      { sideEffecting: true },
    );
    expect(Date.now() - startedAt).toBeLessThan(5000);
    expect(outcome).toMatchObject({
      ok: false,
      isError: true,
      status: 'outcome_unknown',
      outcomeUnknown: true,
    });
    expect(outcome.output).toContain('结果未知');
    expect(outcome.output).not.toContain('已取消');

    const readOutcome = await client.callTool('read_graph', {}, 1, { sideEffecting: false });
    expect(readOutcome.outcomeUnknown).toBeUndefined();
  }, 30_000);

  it('真实进程断开后新写调用快速失败且标记请求未发送（不触发发送/非 outcome_unknown）', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wbfm-mcp-memory-disconnect-'));
    const graphPath = path.join(dir, 'memory.jsonl');
    const { client, transport } = await realMemoryClient(graphPath);
    await client.listTools('external-memory');
    await transport.stop();
    const startedAt = Date.now();
    const outcome = await client.callTool(
      'create_entities',
      {
        entities: [{
          name: 'v710-after-stop',
          entityType: 'test',
          observations: ['after-stop'],
        }],
      },
      10_000,
      { sideEffecting: true },
    );
    expect(Date.now() - startedAt).toBeLessThan(2000);
    expect(outcome).toMatchObject({ ok: false, isError: true, status: 'failed' });
    expect(outcome.outcomeUnknown).toBeUndefined();
    expect(outcome.output).toContain('请求未发送');
    expect(graphText(graphPath)).not.toContain('v710-after-stop');
  }, 30_000);
});
