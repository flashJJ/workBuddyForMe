import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMcpClient, type McpClient } from '../client';
import { spawnStdioTransport } from '../stdio-transport';

/**
 * v7.10 Task 7：真实外部 MCP 服务器（@modelcontextprotocol/server-filesystem 2026.8.31）矩阵补证。
 * 验证真实第三方 stdio 服务器的工具发现、真实读写、预中止零调用、写超时 outcome_unknown 语义。
 * 与 cancel-external-memory.test.ts 共同覆盖两个官方真实外部 stdio 服务器（filesystem/memory）；其他厂商/HTTP 真实服务器矩阵登记为 blocked。
 */
const require = createRequire(import.meta.url);
const SERVER_PATH = require.resolve('@modelcontextprotocol/server-filesystem/dist/index.js');

const clients: McpClient[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.close().catch(() => undefined);
  }
});

async function realFilesystemClient(dir: string): Promise<{
  client: McpClient;
  transport: ReturnType<typeof spawnStdioTransport>;
}> {
  const transport = spawnStdioTransport({
    command: process.execPath,
    args: [SERVER_PATH, dir],
    cancelGraceMs: 100,
  });
  const client = createMcpClient({ transport });
  transport.setMessageHandler((message) => client.handleMessage(message));
  await client.initialize();
  clients.push(client);
  return { client, transport };
}

describe('v7.10 Task 7：真实外部 MCP 服务器取消/副作用矩阵（server-filesystem）', () => {
  it('工具发现与真实读写成功；预中止写调用零请求、文件不创建', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wbfm-mcp-real-'));
    const { client } = await realFilesystemClient(dir);
    const tools = await client.listTools('external-fs');
    const names = tools.map((tool) => tool.name);
    expect(names).toContain('read_text_file');
    expect(names).toContain('write_file');
    expect(tools.find((tool) => tool.name === 'read_text_file')?.permission).toBe('read');
    // 真实 server-filesystem 对 write_file 声明 destructiveHint → 保守映射为 danger（非 read）
    expect(tools.find((tool) => tool.name === 'write_file')?.permission).toBe('danger');

    const source = path.join(dir, 'seed.txt');
    writeFileSync(source, 'v710-real-mcp', 'utf8');
    const read = await client.callTool('read_text_file', { path: source }, 5000, { sideEffecting: false });
    expect(read).toMatchObject({ ok: true, isError: false });
    expect(read.output).toContain('v710-real-mcp');

    const target = path.join(dir, 'written.txt');
    const write = await client.callTool('write_file', { path: target, content: 'v710-real-write' }, 5000, {
      sideEffecting: true,
    });
    expect(write).toMatchObject({ ok: true, isError: false });
    expect(readFileSync(target, 'utf8')).toBe('v710-real-write');

    const aborted = new AbortController();
    aborted.abort();
    const skippedPath = path.join(dir, 'never-created.txt');
    const skipped = await client.callTool('write_file', { path: skippedPath, content: 'nope' }, 5000, {
      signal: aborted.signal,
      sideEffecting: true,
    });
    expect(skipped).toMatchObject({ ok: false, status: 'cancelled' });
    expect(skipped.outcomeUnknown).toBeUndefined();
    expect(existsSync(skippedPath)).toBe(false);
  }, 30_000);

  it('真实写调用超时 → outcome_unknown（不谎称未执行/不自动重试）；只读超时不标 outcome_unknown', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wbfm-mcp-real-timeout-'));
    const { client } = await realFilesystemClient(dir);
    const tools = await client.listTools('external-fs');
    expect(tools.some((tool) => tool.name === 'write_file')).toBe(true);

    const startedAt = Date.now();
    // 4MB 写入让真实服务器处理超过 5ms 超时阈值，稳定触发写超时分类（文件是否最终写入未知）
    const outcome = await client.callTool(
      'write_file',
      { path: path.join(dir, 'timeout.txt'), content: 'x'.repeat(4_000_000) },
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

    const readOutcome = await client.callTool(
      'read_text_file',
      { path: path.join(dir, 'missing.txt') },
      1,
      { sideEffecting: false },
    );
    expect(readOutcome.outcomeUnknown).toBeUndefined();
  }, 30_000);

  it('真实进程断开后新写调用快速失败且标记请求未发送（不触发发送/非 outcome_unknown）', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wbfm-mcp-real-disconnect-'));
    const { client, transport } = await realFilesystemClient(dir);
    await client.listTools('external-fs');
    await transport.stop();
    const startedAt = Date.now();
    const outcome = await client.callTool(
      'write_file',
      { path: path.join(dir, 'never-sent.txt'), content: 'after-stop' },
      10_000,
      { sideEffecting: true },
    );
    expect(Date.now() - startedAt).toBeLessThan(2000);
    expect(outcome).toMatchObject({ ok: false, isError: true, status: 'failed' });
    expect(outcome.outcomeUnknown).toBeUndefined();
    expect(outcome.output).toContain('请求未发送');
    expect(existsSync(path.join(dir, 'never-sent.txt'))).toBe(false);
  }, 30_000);
});
