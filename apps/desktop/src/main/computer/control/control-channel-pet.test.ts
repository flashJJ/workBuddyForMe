import { afterEach, describe, expect, it } from 'vitest';
import { INTERNAL_CONTROL_TOKEN_HEADER, type ScreenSnapshotResponse } from '@wbfm/shared/schemas';
import { startComputerChannel, type ComputerChannel } from '../control-channel';

const SNAPSHOT: ScreenSnapshotResponse = {
  imageBase64: '',
  mimeType: 'image/png',
  width: 1,
  height: 1,
  sourceWidth: 1,
  sourceHeight: 1,
  originX: 0,
  originY: 0,
  scaleFactor: 1,
};
const PET_TOKEN = 'p'.repeat(48);

let channel: ComputerChannel | null = null;

afterEach(async () => {
  await channel?.close();
  channel = null;
});

async function post(path: string, token: string | null, body: unknown) {
  const res = await fetch(`${channel!.url}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

async function start(petEnabled = true, internalToken?: string) {
  channel = await startComputerChannel({
    handlers: {
      snapshot: async () => SNAPSHOT,
      petStatus: async () => ({
        open: true,
        modelId: 'haru',
        presenceEnabled: false,
        presencePaused: false,
      }),
      petCommand: async (args) => {
        if (args.action === 'say') return { ok: true, open: true, modelId: 'haru' };
        throw Object.assign(new Error('closed'), { status: 409, code: 'pet_closed' });
      },
    },
    ...(internalToken ? { internalToken } : {}),
    pet: {
      enabled: () => petEnabled,
      authenticate: (req) => req.headers.authorization === `Bearer ${PET_TOKEN}`,
    },
  });
  return channel;
}

describe('控制通道 /pet/*（v5.7 Pet MCP）', () => {
  it('启用时独立 Bearer 通过，返回状态', async () => {
    await start();
    const res = await post('/pet/status', PET_TOKEN, {});
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ open: true, modelId: 'haru' });
  });

  it('未授权 401；未启用 404；computer token 不能调用 /pet/*', async () => {
    await start();
    expect((await post('/pet/status', null, {})).status).toBe(401);
    expect((await post('/pet/status', channel!.token, {})).status).toBe(401);
    await channel!.close();
    await start(false);
    expect((await post('/pet/status', PET_TOKEN, {})).status).toBe(404);
  });

  it('v7.70 B-273：内部双凭证在 Pet MCP 关闭时仍可调用 /pet/*（单个 computer Bearer 仍被拒）', async () => {
    const internalToken = 'i'.repeat(32);
    await start(false, internalToken);
    expect((await post('/pet/status', channel!.token, {})).status).toBe(404);
    const headers = {
      'content-type': 'application/json',
      authorization: `Bearer ${channel!.token}`,
      [INTERNAL_CONTROL_TOKEN_HEADER]: internalToken,
    };
    const ok = await fetch(`${channel!.url}/pet/status`, { method: 'POST', headers, body: '{}' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ open: true, modelId: 'haru' });
    const wrong = await fetch(`${channel!.url}/pet/status`, {
      method: 'POST',
      headers: { ...headers, [INTERNAL_CONTROL_TOKEN_HEADER]: 'x'.repeat(32) },
      body: '{}',
    });
    expect(wrong.status).toBe(404);
  });

  it('参数非法 422；业务错误携带 409', async () => {
    await start();
    expect(
      (await post('/pet/command', PET_TOKEN, { action: 'say', text: '' })).status,
    ).toBe(422);
    const res = await post('/pet/command', PET_TOKEN, { action: 'close' });
    expect(res.status).toBe(409);
    expect(res.json).toEqual({ error: 'pet_closed' });
  });
});
