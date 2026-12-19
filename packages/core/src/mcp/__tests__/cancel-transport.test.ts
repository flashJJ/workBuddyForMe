import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createMcpClient } from '../client';
import { createMcpHttpClient } from '../http-transport';
import { spawnStdioTransport } from '../stdio-transport';

const FIXTURE_PATH = fileURLToPath(new URL('../fixtures/mini-mcp-server.mjs', import.meta.url));
const transports: ReturnType<typeof spawnStdioTransport>[] = [];
let server: Server | null = null;

afterEach(async () => {
  if (!server) return;
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
});

afterAll(async () => {
  await Promise.all(transports.map((t) => t.stop()));
});

function listen(target: Server): Promise<number> {
  return new Promise((resolve) => {
    target.listen(0, '127.0.0.1', () => {
      const address = target.address();
      resolve(typeof address === 'object' && address ? address.port : 0);
    });
  });
}

async function stdioClient() {
  const transport = spawnStdioTransport({
    command: process.execPath,
    args: [FIXTURE_PATH],
    cancelGraceMs: 120,
  });
  transports.push(transport);
  const client = createMcpClient({ transport });
  transport.setMessageHandler((message) => client.handleMessage(message));
  await client.initialize();
  await client.listTools('demo');
  return client;
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

describe('v7.10 Task 5：MCP stdio 取消通知与有界宽限', () => {
  it('服务端在宽限内响应取消 → 采用真实响应（notifications/cancelled 生效）', async () => {
    const client = await stdioClient();
    const controller = new AbortController();
    const pending = client.callTool('slow_ack', {}, 5000, {
      signal: controller.signal,
      sideEffecting: true,
    });
    controller.abort();
    const outcome = await pending;
    expect(outcome).toMatchObject({ ok: true, isError: false });
    expect(outcome.output).toContain('cancel-ack:');
    expect(outcome.outcomeUnknown).toBeUndefined();
  }, 15_000);

  it('写调用超时（无 signal）→ outcome_unknown（可能已生效），不自动重试', async () => {
    const client = await stdioClient();
    const outcome = await client.callTool('hang', {}, 60, { sideEffecting: true });
    expect(outcome).toMatchObject({
      ok: false,
      isError: true,
      status: 'outcome_unknown',
      outcomeUnknown: true,
    });
    expect(outcome.output).toContain('结果未知');
  }, 15_000);

  it('服务端忽略取消 → 有界宽限后有界返回 outcome_unknown（写）/ cancelled（只读），不谎称未执行', async () => {
    const client = await stdioClient();
    const writeController = new AbortController();
    const startedAt = Date.now();
    const writePending = client.callTool('hang', {}, 5000, {
      signal: writeController.signal,
      sideEffecting: true,
    });
    writeController.abort();
    const writeOutcome = await writePending;
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(80);
    expect(writeOutcome).toMatchObject({
      ok: false,
      isError: true,
      status: 'outcome_unknown',
      outcomeUnknown: true,
    });
    expect(writeOutcome.output).toContain('结果未知');
    expect(writeOutcome.output).not.toContain('已取消');

    const readController = new AbortController();
    const readPending = client.callTool('hang', {}, 5000, {
      signal: readController.signal,
      sideEffecting: false,
    });
    readController.abort();
    const readOutcome = await readPending;
    expect(readOutcome).toMatchObject({ ok: false, status: 'cancelled' });
    expect(readOutcome.outcomeUnknown).toBeUndefined();
  }, 15_000);
});

describe('v7.10 Task 5：MCP HTTP 取消通知与有界宽限', () => {
  function startHttpServer() {
    const pending = new Map<number, { res: import('node:http').ServerResponse; name: string }>();
    const cancelNotifications: number[] = [];
    const receivedCall = deferred<number>();
    server = createServer((request, response) => {
      let raw = '';
      request.on('data', (chunk) => { raw += String(chunk); });
      request.on('end', () => {
        if (request.method === 'DELETE') {
          response.writeHead(200).end();
          return;
        }
        const message = JSON.parse(raw) as {
          id?: number; method: string; params?: { name?: string; requestId?: number };
        };
        if (message.method === 'notifications/cancelled') {
          const requestId = message.params?.requestId;
          if (requestId !== undefined) cancelNotifications.push(requestId);
          const waiting = requestId !== undefined ? pending.get(requestId) : undefined;
          if (waiting && waiting.name === 'slow') {
            pending.delete(requestId!);
            response.writeHead(202).end();
            waiting.res.writeHead(200, { 'content-type': 'application/json' });
            waiting.res.end(JSON.stringify({
              jsonrpc: '2.0', id: requestId,
              result: { content: [{ type: 'text', text: 'http-cancel-ack' }] },
            }));
            return;
          }
          response.writeHead(202).end();
          return;
        }
        if (message.method === 'tools/call') {
          const id = message.id!;
          pending.set(id, { res: response, name: message.params?.name ?? '' });
          receivedCall.resolve(id);
          // hang 故意不响应；slow 等待取消通知后由上面分支响应
          return;
        }
        response.writeHead(200, { 'content-type': 'application/json' });
        if (message.method === 'initialize') {
          response.end(JSON.stringify({
            jsonrpc: '2.0', id: message.id,
            result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } },
          }));
          return;
        }
        response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [] } }));
      });
    });
    return { pending, cancelNotifications, receivedCall };
  }

  it('HTTP：取消通知后宽限内真实响应优先；忽略取消则 outcome_unknown 且不发自动重试', async () => {
    const harness = startHttpServer();
    const port = await listen(server!);
    const client = createMcpHttpClient({
      url: `http://127.0.0.1:${port}/mcp`,
      cancelGraceMs: 150,
    });
    await client.initialize();

    const controller = new AbortController();
    const pendingSlow = client.callTool('slow', {}, 5000, {
      signal: controller.signal,
      sideEffecting: true,
    });
    await harness.receivedCall.promise;
    controller.abort();
    const slowOutcome = await pendingSlow;
    expect(slowOutcome).toMatchObject({ ok: true });
    expect(slowOutcome.output).toBe('http-cancel-ack');
    expect(harness.cancelNotifications).toHaveLength(1);

    // 复用同一 server：hang 工具在取消宽限超时后归 outcome_unknown，且服务端收到取消通知
    const hangController = new AbortController();
    const pendingHang = client.callTool('hang', {}, 5000, {
      signal: hangController.signal,
      sideEffecting: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const startedAt = Date.now();
    hangController.abort();
    const hangOutcome = await pendingHang;
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(100);
    expect(hangOutcome).toMatchObject({
      ok: false, status: 'outcome_unknown', outcomeUnknown: true,
    });
    expect(hangOutcome.output).not.toContain('已取消');
    expect(harness.cancelNotifications.length).toBeGreaterThanOrEqual(2);
  }, 15_000);
});
