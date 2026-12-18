import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScreenSnapshotResponse } from '@wbfm/shared/schemas';
import {
  removeChannelDiscovery,
  startComputerChannel,
  writeChannelDiscovery,
  type ComputerChannel,
  type ComputerChannelHandlers,
} from './control-channel';
import { READ_ROUTES, WRITE_ROUTES } from './control/routes';
import { DESKTOP_WRITE_MAX_BODY_BYTES } from './control/write-guard';

const FAKE_SNAPSHOT: ScreenSnapshotResponse = {
  imageBase64: Buffer.from('png-bytes').toString('base64'), mimeType: 'image/png',
  width: 800, height: 600, sourceWidth: 800, sourceHeight: 600,
  originX: 0, originY: 0, scaleFactor: 1,
};

/** v7.10 Task 0：写路由默认关闭的统一错误信封 */
const WRITE_DISABLED = {
  ok: false, phase: 'pre_execution', errorCode: 'write_channel_disabled', reasonCode: 'DESKTOP_WRITE_DISABLED',
};

let channel: ComputerChannel | null = null;
let tmpDir: string | null = null;

afterEach(async () => {
  await channel?.close();
  channel = null;
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function post(url: string, token: string | null, body: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

async function rawRequest(
  url: string, token: string | null, init: { method?: string; contentType?: string; body?: string },
): Promise<{ status: number; json: unknown }> {
  const method = init.method ?? 'POST';
  const headers: Record<string, string> = {};
  if (init.contentType) headers['content-type'] = init.contentType;
  if (token) headers.authorization = `Bearer ${token}`;
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const res = await fetch(url, { method, headers, ...(hasBody ? { body: init.body ?? '{}' } : {}) });
  return { status: res.status, json: await res.json() };
}

/** 全部 11 个写 handler 的 spy，用于断言默认拒绝时到达次数为 0 */
function createWriteSpies() {
  const ok = async () => ({ ok: true as const });
  return {
    mouseMove: vi.fn(ok), mouseClick: vi.fn(ok), mouseScroll: vi.fn(ok),
    keyboardType: vi.fn(ok), keyboardPress: vi.fn(ok), windowFocus: vi.fn(ok),
    appLaunch: vi.fn(ok), browserOpen: vi.fn(ok), browserClick: vi.fn(ok),
    browserType: vi.fn(ok), browserClose: vi.fn(ok),
  };
}

function expectWriteDenied(res: { status: number; json: unknown }, label = ''): void {
  expect(res.status, label).toBe(403);
  expect(res.json, label).toEqual(WRITE_DISABLED);
}

function expectNoWriteCalls(spies: ReturnType<typeof createWriteSpies>): void {
  for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
}

describe('控制通道路由分类（v7.10 Task 0）', () => {
  it('写路由恰好 11 条，其余路由全部归为只读', () => {
    expect(WRITE_ROUTES.map((r) => r.path)).toEqual([
      '/input/mouse-move', '/input/mouse-click', '/input/mouse-scroll',
      '/input/keyboard-type', '/input/keyboard-press', '/windows/focus', '/app/launch',
      '/browser/open', '/browser/click', '/browser/type', '/browser/close',
    ]);
    expect(READ_ROUTES.map((r) => r.path).sort()).toEqual([
      '/browser/observe', '/browser/read', '/browser/snapshot', '/displays/list',
      '/input/mouse-position', '/pet/command', '/pet/status', '/screen/snapshot',
      '/uia/list', '/windows/list',
    ]);
  });
});

describe('控制通道（v7.10 Task 0 写路由默认拒绝）', () => {
  it('11 条写路由带有效 Bearer + JSON body 均返回 403 且 handler 为 0', async () => {
    const spies = createWriteSpies();
    channel = await startComputerChannel({ handlers: spies as unknown as ComputerChannelHandlers });
    for (const route of WRITE_ROUTES) {
      const res = await post(`${channel.url}${route.path}`, channel.token, { runId: 'r1' });
      expectWriteDenied(res, route.path);
    }
    expectNoWriteCalls(spies);
  });

  it('写路由缺失/错误 Bearer 返回 401 pre_execution 且不调用 handler', async () => {
    const spies = createWriteSpies();
    channel = await startComputerChannel({ handlers: spies as unknown as ComputerChannelHandlers });
    for (const token of [null, 'wrong-token']) {
      const res = await post(`${channel.url}/input/mouse-move`, token, { x: 1, y: 2 });
      expect(res.status).toBe(401);
      expect(res.json).toEqual({ ok: false, phase: 'pre_execution', errorCode: 'unauthorized' });
    }
    expect((await post(`${channel.url}/input/mouse-click`, 'wrong-token', { x: 1, y: 2 })).status).toBe(401);
    expectNoWriteCalls(spies);
  });

  it('写路径非 POST（GET/PUT）返回 405 pre_execution 且不调用 handler', async () => {
    const spies = createWriteSpies();
    channel = await startComputerChannel({ handlers: spies as unknown as ComputerChannelHandlers });
    for (const route of WRITE_ROUTES) {
      const res = await rawRequest(`${channel.url}${route.path}`, channel.token, { method: 'GET' });
      expect(res.status, route.path).toBe(405);
      expect(res.json, route.path).toEqual({ ok: false, phase: 'pre_execution', errorCode: 'method_not_allowed' });
    }
    const put = await rawRequest(`${channel.url}/input/mouse-move`, channel.token, { method: 'PUT' });
    expect(put.status).toBe(405);
    expect(put.json).toEqual({ ok: false, phase: 'pre_execution', errorCode: 'method_not_allowed' });
    expectNoWriteCalls(spies);
  });

  it('content-type 非 JSON 返回 415，带 charset 的 JSON 仍进入 403 默认拒绝', async () => {
    const spies = createWriteSpies();
    channel = await startComputerChannel({ handlers: spies as unknown as ComputerChannelHandlers });
    const plain = await rawRequest(`${channel.url}/input/keyboard-type`, channel.token, {
      contentType: 'text/plain', body: '{"text":"hi"}',
    });
    expect(plain.status).toBe(415);
    expect(plain.json).toEqual({ ok: false, phase: 'pre_execution', errorCode: 'unsupported_media_type' });

    const withCharset = await rawRequest(`${channel.url}/input/keyboard-type`, channel.token, {
      contentType: 'application/json; charset=utf-8', body: '{"text":"hi"}',
    });
    expectWriteDenied(withCharset);
    expectNoWriteCalls(spies);
  });

  it('body 超过 64 KiB 返回 413，恰好 64 KiB 仍为 403 默认拒绝', async () => {
    const spies = createWriteSpies();
    channel = await startComputerChannel({ handlers: spies as unknown as ComputerChannelHandlers });
    const prefix = '{"text":"';
    const suffix = '"}';
    const exact = `${prefix}${'a'.repeat(DESKTOP_WRITE_MAX_BODY_BYTES - prefix.length - suffix.length)}${suffix}`;
    expect(Buffer.byteLength(exact)).toBe(DESKTOP_WRITE_MAX_BODY_BYTES);
    const exactRes = await rawRequest(`${channel.url}/input/keyboard-type`, channel.token, {
      contentType: 'application/json', body: exact,
    });
    expectWriteDenied(exactRes);

    const oversized = `${prefix}${'a'.repeat(DESKTOP_WRITE_MAX_BODY_BYTES)}${suffix}`;
    expect(Buffer.byteLength(oversized)).toBeGreaterThan(DESKTOP_WRITE_MAX_BODY_BYTES);
    const tooLarge = await rawRequest(`${channel.url}/input/keyboard-type`, channel.token, {
      contentType: 'application/json', body: oversized,
    });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.json).toEqual({ ok: false, phase: 'pre_execution', errorCode: 'body_too_large' });
    expectNoWriteCalls(spies);
  });

  it('未注入 handler / 非法参数仍先命中写守卫返回 403（不返回 404/422）', async () => {
    channel = await startComputerChannel({ handlers: { snapshot: async () => FAKE_SNAPSHOT } });
    const missingHandler = await post(`${channel.url}/input/mouse-move`, channel.token, { x: 1, y: 2 });
    expectWriteDenied(missingHandler);
    // 写守卫不 parse body：非法参数同样 403，不走 schema 422
    const badArgs = await post(`${channel.url}/input/mouse-move`, channel.token, { x: 'bad' });
    expectWriteDenied(badArgs);
  });
});

describe('控制通道（只读路由保留既有行为）', () => {
  it('browser/observe 路由校验参数并返回只读观察结果', async () => {
    const got: unknown[] = [];
    channel = await startComputerChannel({
      handlers: {
        snapshot: async () => FAKE_SNAPSHOT,
        browserObserve: async (args) => {
          got.push(args);
          return {
            ok: true, domain: 'example.com', urlHash: 'h', frameId: 'main', pageGeneration: 1,
            coordinateMapping: 'dom-only', elements: [], truncated: false,
          };
        },
      },
    });
    const res = await post(`${channel.url}/browser/observe`, channel.token, { runId: 'r1', maxElements: 80 });
    expect(res.status).toBe(200);
    expect(got).toEqual([{ runId: 'r1', maxElements: 80 }]);
    // v7.10 R1-5：desktop 读路由不补默认值，缺默认字段拒绝
    expect((await post(`${channel.url}/browser/observe`, channel.token, { runId: 'r1' })).status).toBe(422);
    expect((await post(`${channel.url}/browser/observe`, channel.token, { runId: 'r1', maxElements: 999 })).status).toBe(422);

    await channel.close();
    channel = await startComputerChannel({ handlers: { snapshot: async () => FAKE_SNAPSHOT } });
    expect((await post(`${channel.url}/browser/observe`, channel.token, { runId: 'r1', maxElements: 80 })).status).toBe(404);
  });

  it('只读输入路由 /input/mouse-position 返回当前位置', async () => {
    channel = await startComputerChannel({
      handlers: { snapshot: async () => FAKE_SNAPSHOT, mousePosition: async () => ({ x: 3, y: 4 }) },
    });
    const pos = await post(`${channel.url}/input/mouse-position`, channel.token, {});
    expect(pos.status).toBe(200);
    expect(pos.json).toEqual({ x: 3, y: 4 });
  });

  it('无 token / 错 token 返回 401（读路由保留旧信封）', async () => {
    channel = await startComputerChannel({ handlers: { snapshot: async () => FAKE_SNAPSHOT } });
    const base = `${channel.url}/screen/snapshot`;
    const missing = await post(base, null, {});
    expect(missing.status).toBe(401);
    expect(missing.json).toEqual({ error: 'unauthorized' });
    const wrong = await post(base, 'wrong', {});
    expect(wrong.status).toBe(401);
    expect(wrong.json).toEqual({ error: 'unauthorized' });
  });

  it('未知路径返回 404；非法参数返回 422', async () => {
    channel = await startComputerChannel({ handlers: { snapshot: async () => FAKE_SNAPSHOT } });
    expect((await post(`${channel.url}/other`, channel.token, {})).status).toBe(404);
    const base = `${channel.url}/screen/snapshot`;
    expect((await post(base, channel.token, { scope: 'region' })).status).toBe(422);
    expect((await post(base, channel.token, { scope: 'window' })).status).toBe(422);
  });

  it('正常截图返回 200 与完整契约', async () => {
    channel = await startComputerChannel({ handlers: { snapshot: async () => FAKE_SNAPSHOT } });
    const { status, json } = await post(`${channel.url}/screen/snapshot`, channel.token, { scope: 'fullscreen' });
    expect(status).toBe(200);
    const snap = json as ScreenSnapshotResponse;
    expect(snap.mimeType).toBe('image/png');
    expect(snap.width).toBe(800);
    expect(snap.scaleFactor).toBe(1);
    expect(Buffer.from(snap.imageBase64, 'base64').toString()).toBe('png-bytes');
  });

  it('handler 抛异常返回 500', async () => {
    channel = await startComputerChannel({
      handlers: { snapshot: async () => { throw new Error('boom'); } },
    });
    expect((await post(`${channel.url}/screen/snapshot`, channel.token, { scope: 'fullscreen' })).status).toBe(500);
  });

  it('发现文件写入后可读回、删除后不存在', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-channel-'));
    const file = path.join(tmpDir, 'computer-channel.json');
    channel = await startComputerChannel({ handlers: { snapshot: async () => FAKE_SNAPSHOT } });
    writeChannelDiscovery(file, {
      version: 1, url: channel.url, token: channel.token, pid: process.pid, startedAt: new Date().toISOString(),
    });
    const info = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(info.url).toBe(channel.url);
    expect(info.token).toBe(channel.token);
    // 用读回的 token 实际调用一次只读路由，验证发现文件端到端可用
    expect((await post(`${info.url}/screen/snapshot`, info.token, { scope: 'fullscreen' })).status).toBe(200);

    removeChannelDiscovery(file);
    expect(fs.existsSync(file)).toBe(false);
    // 再删一次不抛错
    removeChannelDiscovery(file);
  });
});
