import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import {
  COMPUTER_CHANNEL_FILE,
  INTERNAL_CONTROL_TOKEN_HEADER,
} from '@wbfm/shared/schemas';
import { captureInternalControlTokenFromEnv } from '@wbfm/core/computer';
import { closeBrowserSession } from '../browser-session-close';

const INTERNAL_TOKEN = 'i'.repeat(64);
let dataDir: string;
let server: http.Server | null = null;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-close-'));
  setDataRootForTest(dataDir);
  captureInternalControlTokenFromEnv({ NODE_ENV: 'test', WBFM_INTERNAL_CONTROL_TOKEN: INTERNAL_TOKEN });
});

afterEach(async () => {
  resetDataRootForTest();
  captureInternalControlTokenFromEnv({ NODE_ENV: 'test' });
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (server) {
    const active = server;
    server = null;
    await new Promise<void>((resolve) => {
      active.closeAllConnections();
      active.close(() => resolve());
    });
  }
});

interface Captured {
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

async function startMockServer(status: number): Promise<Captured[]> {
  const requests: Captured[] = [];
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(status === 200 ? { ok: true } : { errorCode: 'internal_close_failed' }));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  fs.writeFileSync(path.join(dataDir, COMPUTER_CHANNEL_FILE), JSON.stringify({
    version: 1,
    url: `http://127.0.0.1:${port}`,
    token: 'computer-token',
    pid: 1,
    startedAt: new Date().toISOString(),
  }));
  return requests;
}

describe('closeBrowserSession 终态清理迁移（v7.10 R1-4）', () => {
  it('走内部清理端点并带双凭证，不再调用 Bearer-only /browser/close', async () => {
    const requests = await startMockServer(200);
    await closeBrowserSession('run-1');
    expect(requests).toHaveLength(1);
    const req = requests[0]!;
    expect(req.url).toBe('/internal/browser-sessions/close');
    expect(req.url).not.toContain('/browser/close');
    expect(req.headers.authorization).toBe('Bearer computer-token');
    expect(req.headers[INTERNAL_CONTROL_TOKEN_HEADER]).toBe(INTERNAL_TOKEN);
    expect(req.body).toBe('{"runId":"run-1"}');
  });

  it('无通道或内部清理失败时静默忽略，不抛出/不阻断终态', async () => {
    await expect(closeBrowserSession('run-1')).resolves.toBeUndefined();
    await startMockServer(500);
    await expect(closeBrowserSession('run-1')).resolves.toBeUndefined();
  });
});
