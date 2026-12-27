import { describe, expect, it } from 'vitest';
import { createDatabase, createProjectRepository, createSettingsRepository } from '@wbfm/database';
import { OPS_COMMANDS } from '@wbfm/shared/ops';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { readOpsMcpEndpointConfig } from './adapter';
import { handleOpsMcpJsonRpc } from './http-server';

function seed() {
  const db = createDatabase(':memory:');
  createSettingsRepository(db).setJson('ops-mcp', {
    allowedClients: ['cli-1'],
    token: '0123456789abcdef',
  });
  const deps = { db, cipher: createWebCipher() } as ServiceDeps;
  return { db, deps };
}

describe('v7.63 Ops MCP 对外端点 JSON-RPC 分发', () => {
  it('端点配置要求 token ≥16 字符；initialize/ping/tools/list 可用且清单与注册表一致', async () => {
    const ctx = seed();
    try {
      expect(readOpsMcpEndpointConfig(ctx.db)).toEqual({
        allowedClients: ['cli-1'],
        token: '0123456789abcdef',
      });
      createSettingsRepository(ctx.db).setJson('ops-mcp', { allowedClients: ['cli-1'], token: 'short' });
      expect(readOpsMcpEndpointConfig(ctx.db).token).toBeNull();
      createSettingsRepository(ctx.db).setJson('ops-mcp', {
        allowedClients: ['cli-1'],
        token: '0123456789abcdef',
      });

      const init = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', { jsonrpc: '2.0', id: 1, method: 'initialize' });
      expect(init?.result).toMatchObject({ serverInfo: { name: 'wbfm-ops' } });
      expect(await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
      const pong = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', { jsonrpc: '2.0', id: 'p', method: 'ping' });
      expect(pong?.result).toEqual({});

      const list = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const tools = (list?.result as { tools: Array<{ name: string }> }).tools;
      expect(tools).toHaveLength(OPS_COMMANDS.length + 2);
      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining(['wbfm.schedule_create', 'wbfm.pet_say', 'wbfm_preview', 'wbfm_execute']),
      );

      const invalid = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', { jsonrpc: '1.0', id: 3, method: 'ping' });
      expect(invalid?.error?.code).toBe(-32600);
      const unknown = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', { jsonrpc: '2.0', id: 4, method: 'nope' });
      expect(unknown?.error?.code).toBe(-32601);
    } finally {
      ctx.db.close();
    }
  });

  it('tools/call 复用授权与运行时：未授权客户端拒绝；只读可调用；写命令 preview→execute 携带令牌生效', async () => {
    const ctx = seed();
    try {
      const denied = await handleOpsMcpJsonRpc(ctx.deps, 'intruder', {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'wbfm.project_list', arguments: {} },
      });
      const deniedResult = denied?.result as {
        isError: boolean;
        structuredContent: { ok: boolean; reason?: string };
      };
      expect(deniedResult.isError).toBe(true);
      expect(deniedResult.structuredContent).toMatchObject({ ok: false, reason: 'unauthorized_client' });

      const listed = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'wbfm.project_list', arguments: {} },
      });
      const listedResult = listed?.result as {
        isError: boolean;
        structuredContent: { ok: boolean; data: { items: unknown[] } };
      };
      expect(listedResult.isError).toBe(false);
      expect(listedResult.structuredContent.ok).toBe(true);
      expect(listedResult.structuredContent.data.items).toEqual([]);

      const preview = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'wbfm_preview',
          arguments: { commandId: 'project.create', args: { name: 'MCP 项目' } },
        },
      });
      const previewResult = preview?.result as {
        isError: boolean;
        structuredContent: { ok: boolean; data: { confirm: { token: string } } };
      };
      expect(previewResult.isError).toBe(false);
      const token = previewResult.structuredContent.data.confirm.token;
      expect(token.length).toBeGreaterThan(0);
      expect(createProjectRepository(ctx.db).listAll()).toHaveLength(0);

      const executed = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'wbfm_execute',
          arguments: { commandId: 'project.create', args: { name: 'MCP 项目' }, confirmToken: token },
        },
      });
      const executedResult = executed?.result as { isError: boolean; structuredContent: { ok: boolean } };
      expect(executedResult.isError).toBe(false);
      expect(executedResult.structuredContent.ok).toBe(true);
      expect(createProjectRepository(ctx.db).listAll().map((project) => project.name)).toContain('MCP 项目');

      const missingName = await handleOpsMcpJsonRpc(ctx.deps, 'cli-1', {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: '', arguments: {} },
      });
      expect(missingName?.error?.code).toBe(-32602);
    } finally {
      ctx.db.close();
    }
  });
});
