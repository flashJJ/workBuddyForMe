import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INTERNAL_BROWSER_SESSION_CLOSE_PATH,
  INTERNAL_CONTROL_TOKEN_ENV,
  INTERNAL_CONTROL_TOKEN_HEADER,
  type ComputerChannelInfo,
} from '@wbfm/shared/schemas';
import { ChannelUnavailableError } from '../channel-client';
import {
  captureInternalControlTokenFromEnv,
  closeRunBrowserSession,
  getInternalControlToken,
  resetInternalControlTokenForTest,
} from './internal-control';

const INTERNAL_TOKEN = 'i'.repeat(64);
let tmpDir: string;
let infoPath: string;
const servers: http.Server[] = [];

interface CapturedRequest {
  url: string;
  method: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

async function startServer(
  handler: (request: CapturedRequest, res: http.ServerResponse) => void,
): Promise<{ url: string; requests: CapturedRequest[] }> {
  const requests: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const captured: CapturedRequest = {
        url: req.url ?? '',
        method: req.method ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(captured);
      handler(captured, res);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { url: `http://127.0.0.1:${port}`, requests };
}

function writeInfo(url: string, token = 'computer-token'): ComputerChannelInfo {
  const info: ComputerChannelInfo = {
    version: 1, url, token, pid: 4321, startedAt: new Date().toISOString(),
  };
  fs.writeFileSync(infoPath, JSON.stringify(info));
  return info;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-internal-'));
  infoPath = path.join(tmpDir, 'computer-channel.json');
  resetInternalControlTokenForTest();
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  })));
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetInternalControlTokenForTest();
});

describe('core 内部凭证闭包（v7.10 R1-2）', () => {
  it('捕获 env 凭证后立即删除 env，并保持闭包值不再读 env', () => {
    const env: NodeJS.ProcessEnv = { [INTERNAL_CONTROL_TOKEN_ENV]: INTERNAL_TOKEN };
    expect(captureInternalControlTokenFromEnv(env)).toBe(INTERNAL_TOKEN);
    expect(env[INTERNAL_CONTROL_TOKEN_ENV]).toBeUndefined();
    process.env[INTERNAL_CONTROL_TOKEN_ENV] = 'other';
    try {
      expect(getInternalControlToken()).toBe(INTERNAL_TOKEN);
    } finally {
      delete process.env[INTERNAL_CONTROL_TOKEN_ENV];
    }
  });

  it('未显式捕获时惰性读取 process.env 并立即删除；空白/缺失返回 null', () => {
    process.env[INTERNAL_CONTROL_TOKEN_ENV] = INTERNAL_TOKEN;
    try {
      expect(getInternalControlToken()).toBe(INTERNAL_TOKEN);
      expect(process.env[INTERNAL_CONTROL_TOKEN_ENV]).toBeUndefined();
    } finally {
      delete process.env[INTERNAL_CONTROL_TOKEN_ENV];
    }
    resetInternalControlTokenForTest();
    const env: NodeJS.ProcessEnv = { [INTERNAL_CONTROL_TOKEN_ENV]: '' };
    expect(captureInternalControlTokenFromEnv(env)).toBeNull();
    expect(env[INTERNAL_CONTROL_TOKEN_ENV]).toBeUndefined();
  });

  it('跨模块副本共享：Next standalone 多 route chunk 各自打包本模块时仍读同一 globalThis 凭证', async () => {
    captureInternalControlTokenFromEnv({ [INTERNAL_CONTROL_TOKEN_ENV]: INTERNAL_TOKEN });
    delete process.env[INTERNAL_CONTROL_TOKEN_ENV];
    vi.resetModules();
    const fresh = await import('./internal-control');
    expect(fresh.getInternalControlToken()).toBe(INTERNAL_TOKEN);
  });
});

describe('closeRunBrowserSession 内部清理客户端（v7.10 R1-4）', () => {
  it('调用内部清理端点并携带双凭证与严格 {runId} body，不携带浏览器指纹头', async () => {
    const mock = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const info = writeInfo(mock.url);
    await closeRunBrowserSession('run-1', { internalToken: INTERNAL_TOKEN, infoPath });
    expect(mock.requests).toHaveLength(1);
    const req = mock.requests[0]!;
    expect(req.url).toBe(INTERNAL_BROWSER_SESSION_CLOSE_PATH);
    expect(req.url).not.toContain('/browser/close');
    expect(req.method).toBe('POST');
    expect(req.headers['content-type']).toBe('application/json');
    expect(req.headers.authorization).toBe(`Bearer ${info.token}`);
    expect(req.headers[INTERNAL_CONTROL_TOKEN_HEADER]).toBe(INTERNAL_TOKEN);
    expect(req.headers['sec-fetch-mode']).toBeUndefined();
    expect(req.headers.origin).toBeUndefined();
    expect(req.body).toBe('{"runId":"run-1"}');
  });

  it('默认读取闭包凭证；缺失内部凭证/发现文件/空 runId 失败且不发起请求', async () => {
    const mock = await startServer((_req, res) => res.end('{}'));
    writeInfo(mock.url);
    await expect(closeRunBrowserSession('run-1', { infoPath }))
      .rejects.toBeInstanceOf(ChannelUnavailableError);
    captureInternalControlTokenFromEnv({ [INTERNAL_CONTROL_TOKEN_ENV]: INTERNAL_TOKEN });
    fs.rmSync(infoPath);
    await expect(closeRunBrowserSession('run-1', { infoPath }))
      .rejects.toBeInstanceOf(ChannelUnavailableError);
    writeInfo(mock.url);
    await expect(closeRunBrowserSession('', { infoPath }))
      .rejects.toBeInstanceOf(ChannelUnavailableError);
    expect(mock.requests).toHaveLength(0);
  });

  it('HTTP 401 internal_unauthorized 归类为带 code 的 ChannelUnavailableError，错误不泄露凭证', async () => {
    const mock = await startServer((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ errorCode: 'internal_unauthorized' }));
    });
    const info = writeInfo(mock.url);
    const error = await closeRunBrowserSession('run-1', {
      internalToken: INTERNAL_TOKEN, infoPath,
    }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ChannelUnavailableError);
    const channelError = error as ChannelUnavailableError;
    expect(channelError.status).toBe(401);
    expect(channelError.code).toBe('internal_unauthorized');
    expect(channelError.message).not.toContain(INTERNAL_TOKEN);
    expect(channelError.message).not.toContain(info.token);
  });

  it('超时失败关闭（有界超时）', async () => {
    const mock = await startServer(() => {
      // 故意不响应
    });
    writeInfo(mock.url);
    await expect(closeRunBrowserSession('run-1', {
      internalToken: INTERNAL_TOKEN, infoPath, timeoutMs: 20,
    })).rejects.toBeInstanceOf(ChannelUnavailableError);
  });
});
