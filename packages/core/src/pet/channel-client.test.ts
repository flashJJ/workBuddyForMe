import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetChannelClient } from './channel-client';

const PET_TOKEN = 'd'.repeat(48);
const dirs: string[] = [];
const servers: http.Server[] = [];

function tempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-channel-'));
  dirs.push(dir);
  return {
    infoPath: path.join(dir, 'computer-channel.json'),
    endpointsPath: path.join(dir, 'pet-endpoints.json'),
  };
}

function writeEndpoints(file: string, enabled: boolean, token = PET_TOKEN) {
  fs.writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      mcp: { enabled, token },
      obs: { enabled: false, token: '', modelId: 'haru' },
    }),
  );
}

async function startServer() {
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${PET_TOKEN}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end('{"error":"unauthorized"}');
      return;
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/pet/status') {
        res.end(JSON.stringify({ open: true, modelId: 'haru', presenceEnabled: false, presencePaused: false }));
      } else {
        res.end(JSON.stringify({ ok: true, open: true, modelId: 'haru' }));
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((r) => server.close(() => r()));
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('Pet 控制通道客户端（v5.7）', () => {
  it('读取发现文件与独立 token，status/command 走 /pet/*', async () => {
    const url = await startServer();
    const { infoPath, endpointsPath } = tempPaths();
    fs.writeFileSync(
      infoPath,
      JSON.stringify({
        version: 1,
        url,
        token: 'computer-token',
        pid: 1,
        startedAt: new Date().toISOString(),
      }),
    );
    writeEndpoints(endpointsPath, true);
    const client = createPetChannelClient({ infoPath, endpointsPath });

    expect(client.getToken()).toBe(PET_TOKEN);
    await expect(client.status()).resolves.toMatchObject({ open: true });
    await expect(client.command({ action: 'say', text: 'hi' })).resolves.toMatchObject({
      ok: true,
      open: true,
    });
  });

  it('未启用时 getToken 为 null，调用抛通道不可用', async () => {
    const { infoPath, endpointsPath } = tempPaths();
    fs.writeFileSync(
      infoPath,
      JSON.stringify({
        version: 1,
        url: 'http://127.0.0.1:1',
        token: 'computer-token',
        pid: 1,
        startedAt: new Date().toISOString(),
      }),
    );
    writeEndpoints(endpointsPath, false);
    const client = createPetChannelClient({ infoPath, endpointsPath });
    expect(client.getToken()).toBeNull();
    await expect(client.status()).rejects.toThrow('未启用');
  });

  it('v7.70 B-273：Pet MCP 关闭时内部凭证（computer Bearer + 内部头）可调用，显式 null 关闭回退', async () => {
    let seenInternal: string | string[] | undefined;
    let seenAuth: string | undefined;
    const server = http.createServer((req, res) => {
      seenAuth = req.headers.authorization;
      seenInternal = req.headers['x-wbfm-internal-token'];
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ open: true, modelId: 'haru', presenceEnabled: false, presencePaused: false }));
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no port');
    const { infoPath, endpointsPath } = tempPaths();
    fs.writeFileSync(
      infoPath,
      JSON.stringify({
        version: 1,
        url: `http://127.0.0.1:${addr.port}`,
        token: 'computer-token',
        pid: 1,
        startedAt: new Date().toISOString(),
      }),
    );
    writeEndpoints(endpointsPath, false);
    const internalToken = 'i'.repeat(32);
    const client = createPetChannelClient({ infoPath, endpointsPath, internalToken });
    await expect(client.status()).resolves.toMatchObject({ open: true });
    expect(seenAuth).toBe('Bearer computer-token');
    expect(seenInternal).toBe(internalToken);

    const strict = createPetChannelClient({ infoPath, endpointsPath, internalToken: null });
    await expect(strict.status()).rejects.toThrow('未启用');
  });

  it('发现文件缺失时返回 null 并拒绝调用', async () => {
    const { infoPath, endpointsPath } = tempPaths();
    writeEndpoints(endpointsPath, true);
    const client = createPetChannelClient({ infoPath, endpointsPath });
    expect(client.getInfo()).toBeNull();
    await expect(client.status()).rejects.toThrow('控制通道');
  });
});
