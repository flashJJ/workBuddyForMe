import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import { createWebCipher } from '@wbfm/core/secrets';
import { POST } from './route';

const holder = vi.hoisted(() => ({ deps: null as unknown }));
vi.mock('@/lib/server/container', () => ({ getServices: () => ({ deps: holder.deps }) }));

const TOKEN = '0123456789abcdef';

let db: ReturnType<typeof createDatabase>;

function request(headers: Record<string, string> = {}, url = 'http://127.0.0.1:42337/api/ops/mcp', body: unknown = { jsonrpc: '2.0', id: 1, method: 'tools/list' }) {
  return new Request(url, {
    method: 'POST',
    headers: { host: '127.0.0.1:42337', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('POST /api/ops/mcp 鉴权与转发', () => {
  beforeEach(() => {
    db = createDatabase(':memory:');
    holder.deps = { db, cipher: createWebCipher() };
  });

  afterEach(() => {
    db.close();
  });

  it('未配置端点时 404；非环回 Host 403', async () => {
    const disabled = await POST(request({ authorization: `Bearer ${TOKEN}`, 'x-ops-mcp-client': 'cli-1' }));
    expect(disabled.status).toBe(404);

    createSettingsRepository(db).setJson('ops-mcp', { allowedClients: ['cli-1'], token: TOKEN });
    const remote = await POST(
      request(
        { host: 'evil.example', authorization: `Bearer ${TOKEN}`, 'x-ops-mcp-client': 'cli-1' },
        'http://evil.example/api/ops/mcp',
      ),
    );
    expect(remote.status).toBe(403);
  });

  it('令牌/客户端头校验后转发 JSON-RPC；通知返回 204', async () => {
    createSettingsRepository(db).setJson('ops-mcp', { allowedClients: ['cli-1'], token: TOKEN });
    const noAuth = await POST(request({ 'x-ops-mcp-client': 'cli-1' }));
    expect(noAuth.status).toBe(401);
    const wrongToken = await POST(request({ authorization: 'Bearer wrong', 'x-ops-mcp-client': 'cli-1' }));
    expect(wrongToken.status).toBe(401);
    const noClient = await POST(request({ authorization: `Bearer ${TOKEN}` }));
    expect(noClient.status).toBe(403);
    const unknownClient = await POST(
      request({ authorization: `Bearer ${TOKEN}`, 'x-ops-mcp-client': 'ghost' }),
    );
    expect(unknownClient.status).toBe(403);

    const ok = await POST(request({ authorization: `Bearer ${TOKEN}`, 'x-ops-mcp-client': 'cli-1' }));
    expect(ok.status).toBe(200);
    const payload = (await ok.json()) as { jsonrpc: string; result: { tools: Array<{ name: string }> } };
    expect(payload.jsonrpc).toBe('2.0');
    expect(payload.result.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['wbfm.project_list', 'wbfm.pet_say', 'wbfm_preview', 'wbfm_execute']),
    );

    const notification = await POST(
      request(
        { authorization: `Bearer ${TOKEN}`, 'x-ops-mcp-client': 'cli-1' },
        'http://127.0.0.1:42337/api/ops/mcp',
        { jsonrpc: '2.0', method: 'notifications/initialized' },
      ),
    );
    expect(notification.status).toBe(204);

    const badJson = await POST(
      new Request('http://127.0.0.1:42337/api/ops/mcp', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:42337',
          authorization: `Bearer ${TOKEN}`,
          'x-ops-mcp-client': 'cli-1',
          'content-type': 'application/json',
        },
        body: '{bad',
      }),
    );
    expect(badJson.status).toBe(400);
  });
});
