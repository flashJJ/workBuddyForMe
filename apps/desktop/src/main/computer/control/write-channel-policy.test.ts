import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScreenSnapshotResponse } from '@wbfm/shared/schemas';
import {
  startComputerChannel,
  type ComputerChannel,
  type ComputerChannelHandlers,
} from '../control-channel';
import type { DesktopWriteChannelPolicy } from './write-guard';

const FAKE_SNAPSHOT: ScreenSnapshotResponse = {
  imageBase64: Buffer.from('png').toString('base64'),
  mimeType: 'image/png',
  width: 800,
  height: 600,
  sourceWidth: 800,
  sourceHeight: 600,
  originX: 0,
  originY: 0,
  scaleFactor: 1,
};

let channel: ComputerChannel | null = null;

afterEach(async () => {
  await channel?.close();
  channel = null;
});

async function post(url: string, token: string, body: unknown) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

function createWriteSpies() {
  const ok = async () => ({ ok: true as const });
  return {
    mouseClick: vi.fn(ok),
    appLaunch: vi.fn(ok),
    windowFocus: vi.fn(ok),
    snapshot: vi.fn(async () => FAKE_SNAPSHOT),
  };
}

async function start(policy?: DesktopWriteChannelPolicy) {
  const spies = createWriteSpies();
  channel = await startComputerChannel({
    handlers: spies as unknown as ComputerChannelHandlers,
    ...(policy ? { writeChannelPolicy: policy } : {}),
  });
  return spies;
}

describe('v7.10 Task 0：控制通道写守卫启动策略映射（TR-0.7）', () => {
  it('缺省策略仍 403 write_channel_disabled（向后兼容默认拒绝）', async () => {
    const spies = await start();
    const res = await post(`${channel!.url}/input/mouse-click`, channel!.token, { x: 1, y: 2 });
    expect(res.status).toBe(403);
    expect(res.json).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'write_channel_disabled',
      reasonCode: 'DESKTOP_WRITE_DISABLED',
    });
    expect(spies.mouseClick).not.toHaveBeenCalled();
  });

  it('打包伪造 E2E env：403 e2e_write_forbidden_packaged 且零副作用', async () => {
    const spies = await start({ state: 'e2e_forbidden_packaged' });
    const res = await post(`${channel!.url}/app/launch`, channel!.token, { target: 'notepad' });
    expect(res.status).toBe(403);
    expect(res.json).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'e2e_write_forbidden_packaged',
      reasonCode: 'E2E_WRITE_FORBIDDEN_PACKAGED',
    });
    expect(spies.appLaunch).not.toHaveBeenCalled();
  });

  it('非回环监听：503 internal_listen_non_loopback 且零副作用', async () => {
    const spies = await start({ state: 'internal_listen_non_loopback' });
    const res = await post(`${channel!.url}/windows/focus`, channel!.token, { title: 'x' });
    expect(res.status).toBe(503);
    expect(res.json).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'internal_listen_non_loopback',
      reasonCode: 'INTERNAL_LISTEN_NON_LOOPBACK',
    });
    expect(spies.windowFocus).not.toHaveBeenCalled();
  });

  it('隔离 E2E redeem-only：缺票头 403 ticket_required 且不调用写 handler', async () => {
    const spies = await start({ state: 'e2e_redeem_only', coreUrl: 'http://127.0.0.1:1' });
    const res = await post(`${channel!.url}/input/mouse-click`, channel!.token, { x: 1, y: 2 });
    expect(res.status).toBe(403);
    expect(res.json).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'ticket_required',
      reasonCode: 'TICKET_REQUIRED',
    });
    expect(spies.mouseClick).not.toHaveBeenCalled();
  });

  it('任一拒绝策略下只读路由保持可用', async () => {
    const spies = await start({ state: 'e2e_forbidden_packaged' });
    const res = await post(`${channel!.url}/screen/snapshot`, channel!.token, {
      scope: 'fullscreen',
    });
    expect(res.status).toBe(200);
    expect((res.json as unknown as ScreenSnapshotResponse).mimeType).toBe('image/png');
    expect(spies.snapshot).toHaveBeenCalledTimes(1);
  });

  it('v7.10 Task 5：dev 默认写关闭且本地急停 epoch 推进后只读路由仍正常', async () => {
    const mousePosition = vi.fn(async () => ({ x: 7, y: 8 }));
    channel = await startComputerChannel({
      handlers: { ...createWriteSpies(), mousePosition } as unknown as ComputerChannelHandlers,
      localStopEpoch: () => 3,
    });
    const write = await post(`${channel.url}/input/mouse-click`, channel.token, { x: 1, y: 2 });
    expect(write.status).toBe(403);
    const read = await post(`${channel.url}/input/mouse-position`, channel.token, {});
    expect(read.status).toBe(200);
    expect(read.json).toEqual({ x: 7, y: 8 });
  });
});
