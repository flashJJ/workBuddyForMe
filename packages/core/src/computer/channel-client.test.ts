import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ComputerChannelInfo, ScreenSnapshotResponse } from '@wbfm/shared/schemas';
import { ChannelUnavailableError, createComputerChannelClient } from './channel-client';

let tmpDir: string;
let infoPath: string;

const INFO: ComputerChannelInfo = {
  version: 1,
  url: 'http://127.0.0.1:59999',
  token: 'tok-abc',
  pid: 1234,
  startedAt: new Date().toISOString(),
};

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-chan-'));
  infoPath = path.join(tmpDir, 'computer-channel.json');
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('computer channel client', () => {
  it('发现文件缺失 / 坏 JSON / 契约不符 → getInfo 返回 null', () => {
    const client = createComputerChannelClient({ infoPath });
    expect(client.getInfo()).toBeNull();

    fs.writeFileSync(infoPath, 'not-json');
    expect(client.getInfo()).toBeNull();

    fs.writeFileSync(infoPath, JSON.stringify({ version: 2 }));
    expect(client.getInfo()).toBeNull();
  });

  it('发现文件合法 → getInfo 返回解析结果', () => {
    fs.writeFileSync(infoPath, JSON.stringify(INFO));
    const client = createComputerChannelClient({ infoPath });
    expect(client.getInfo()).toEqual(INFO);
  });

  it('无发现文件时 snapshot 抛 ChannelUnavailableError', async () => {
    const client = createComputerChannelClient({ infoPath });
    await expect(client.snapshot({ scope: 'fullscreen' })).rejects.toBeInstanceOf(ChannelUnavailableError);
  });

  it('snapshot 发送 bearer 头并解析响应', async () => {
    fs.writeFileSync(infoPath, JSON.stringify(INFO));
    const snap: ScreenSnapshotResponse = {
      imageBase64: 'aGk=',
      mimeType: 'image/png',
      width: 100,
      height: 50,
      sourceWidth: 200,
      sourceHeight: 100,
      originX: 0,
      originY: 0,
      scaleFactor: 0.5,
    };
    let seenAuth = '';
    let seenBody = '';
    const fetchImpl: typeof fetch = (async (_url: unknown, init?: RequestInit) => {
      seenAuth = String((init?.headers as Record<string, string>).authorization ?? '');
      seenBody = String(init?.body ?? '');
      return new Response(JSON.stringify(snap), { status: 200 });
    }) as typeof fetch;

    const client = createComputerChannelClient({ infoPath, fetchImpl });
    const result = await client.snapshot({ scope: 'region', region: { x: 1, y: 2, width: 3, height: 4 } });
    expect(seenAuth).toBe(`Bearer ${INFO.token}`);
    expect(JSON.parse(seenBody)).toEqual({ scope: 'region', region: { x: 1, y: 2, width: 3, height: 4 } });
    expect(result.width).toBe(100);
  });

  it('displaysList 校验几何快照且不触发截图参数', async () => {
    fs.writeFileSync(infoPath, JSON.stringify(INFO));
    const snapshot = {
      geometryVersion: 3, observedAt: 1000,
      displays: [{
        displayId: 'left', geometryVersion: 3, scaleFactor: 1.5,
        boundsPhysical: { x: -1920, y: 0, width: 1920, height: 1080 },
        workAreaPhysical: { x: -1920, y: 0, width: 1920, height: 1040 },
        boundsDip: { x: -1280, y: 0, width: 1280, height: 720 },
        isPrimary: false, observedAt: 1000,
      }],
    };
    let seenUrl = '';
    const fetchImpl: typeof fetch = (async (url: unknown) => {
      seenUrl = String(url);
      return new Response(JSON.stringify(snapshot), { status: 200 });
    }) as typeof fetch;
    const client = createComputerChannelClient({ infoPath, fetchImpl });
    await expect(client.displaysList()).resolves.toEqual(snapshot);
    expect(seenUrl).toContain('/displays/list');
  });

  it('HTTP 非 2xx / 网络错误 → ChannelUnavailableError', async () => {
    fs.writeFileSync(infoPath, JSON.stringify(INFO));
    const unauth: typeof fetch = (async () => new Response('{"error":"unauthorized"}', { status: 401 })) as typeof fetch;
    await expect(
      createComputerChannelClient({ infoPath, fetchImpl: unauth }).snapshot({ scope: 'fullscreen' }),
    ).rejects.toBeInstanceOf(ChannelUnavailableError);

    const boom: typeof fetch = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as typeof fetch;
    await expect(
      createComputerChannelClient({ infoPath, fetchImpl: boom }).snapshot({ scope: 'fullscreen' }),
    ).rejects.toBeInstanceOf(ChannelUnavailableError);
  });

  it('HTTP 错误响应携带脱敏 error code 与状态（如 uia_permission_denied → 403）', async () => {
    fs.writeFileSync(infoPath, JSON.stringify(INFO));
    const denied: typeof fetch = (async () => new Response(
      '{"error":"uia_permission_denied"}', { status: 403 },
    )) as typeof fetch;
    const err = await createComputerChannelClient({ infoPath, fetchImpl: denied })
      .uiaList({ windowHandle: '1234', maxNodes: 10 }).catch((error: unknown) => error);
    expect(err).toBeInstanceOf(ChannelUnavailableError);
    expect(err).toMatchObject({ status: 403, code: 'uia_permission_denied' });
  });

  it('browserObserve 走后向 /browser/observe 并传递参数', async () => {
    fs.writeFileSync(infoPath, JSON.stringify(INFO));
    let seenUrl = '';
    let seenBody = '';
    const fetchImpl: typeof fetch = (async (url: unknown, init?: RequestInit) => {
      seenUrl = String(url);
      seenBody = String(init?.body ?? '');
      return new Response(JSON.stringify({
        ok: true, domain: 'example.com', urlHash: 'h', frameId: 'main', pageGeneration: 1,
        coordinateMapping: 'dom-only', elements: [],
      }), { status: 200 });
    }) as typeof fetch;
    const client = createComputerChannelClient({ infoPath, fetchImpl });
    const result = await client.browserObserve({ runId: 'r1', maxElements: 80 });
    expect(seenUrl).toContain('/browser/observe');
    expect(JSON.parse(seenBody)).toEqual({ runId: 'r1', maxElements: 80 });
    expect(result).toMatchObject({ ok: true, frameId: 'main' });
  });

  it('v7.10 R1-5：协议层不二次 parse/补默认，缺少字段的 body 原样发送', async () => {
    fs.writeFileSync(infoPath, JSON.stringify(INFO));
    let called = 0;
    let seenBody = '';
    const fetchImpl: typeof fetch = (async (_url: unknown, init?: RequestInit) => {
      called += 1;
      seenBody = String(init?.body ?? '');
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const client = createComputerChannelClient({ infoPath, fetchImpl });
    await client.snapshot({ scope: 'region' } as never);
    expect(called).toBe(1);
    expect(JSON.parse(seenBody)).toEqual({ scope: 'region' });
  });
});
