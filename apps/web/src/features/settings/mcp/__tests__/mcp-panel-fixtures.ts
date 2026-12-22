import type { McpServerInfo } from '@wbfm/shared/types';

export function makeServer(partial: Partial<McpServerInfo> & { id: string; name: string }): McpServerInfo {
  return {
    transport: 'stdio',
    command: 'npx',
    args: [],
    env: {},
    url: '',
    headers: {},
    enabled: true,
    status: 'connected',
    statusDetail: null,
    toolCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

export function ok(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
