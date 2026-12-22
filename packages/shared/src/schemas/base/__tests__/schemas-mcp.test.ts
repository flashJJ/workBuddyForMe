import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_ENABLED_TOOLS_MAX,
  assistantCreateSchema,
  buildMcpToolName,
  isMcpToolName,
  mcpServerCreateSchema,
  mcpServerUpdateSchema,
  parseMcpToolName,
} from '../../../index';

describe('mcp server schemas (v0.6)', () => {
  it('stdio 创建：args/env 填默认值，enabled 可选', () => {
    const parsed = mcpServerCreateSchema.parse({
      transport: 'stdio',
      name: 'filesystem',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', 'D:/docs'],
    });
    if (parsed.transport !== 'stdio') throw new Error('unreachable');
    expect(parsed.args).toEqual(['-y', '@modelcontextprotocol/server-filesystem', 'D:/docs']);
    expect(parsed.env).toEqual({});
    expect(parsed.enabled).toBeUndefined();
  });

  it('服务器名即命名空间：必须标识符安全', () => {
    expect(mcpServerCreateSchema.safeParse({ transport: 'stdio', name: 'fs1', command: 'x' }).success).toBe(true);
    expect(mcpServerCreateSchema.safeParse({ transport: 'stdio', name: 'my_fs-2', command: 'x' }).success).toBe(true);
    // 中文/空格/点号会破坏 mcp:<server>:<tool> 命名空间，拒绝
    expect(mcpServerCreateSchema.safeParse({ transport: 'stdio', name: '文件系统', command: 'x' }).success).toBe(false);
    expect(mcpServerCreateSchema.safeParse({ transport: 'stdio', name: 'a b', command: 'x' }).success).toBe(false);
    expect(mcpServerCreateSchema.safeParse({ transport: 'stdio', name: '-lead', command: 'x' }).success).toBe(false);
  });

  it('stdio 必须带 command；http 分支校验 url（M2 预留）', () => {
    expect(mcpServerCreateSchema.safeParse({ transport: 'stdio', name: 'fs' }).success).toBe(false);
    const http = mcpServerCreateSchema.safeParse({
      transport: 'http',
      name: 'remote',
      url: 'https://mcp.example.com/mcp',
    });
    expect(http.success).toBe(true);
    expect(
      mcpServerCreateSchema.safeParse({ transport: 'http', name: 'remote', url: 'ftp://x' }).success,
    ).toBe(false);
  });

  it('更新体必须带 transport 且至少一个更新字段', () => {
    expect(mcpServerUpdateSchema.safeParse({}).success).toBe(false);
    expect(mcpServerUpdateSchema.safeParse({ transport: 'stdio' }).success).toBe(false);
    const parsed = mcpServerUpdateSchema.parse({ transport: 'stdio', enabled: false });
    expect(parsed.enabled).toBe(false);
    // 允许跨 transport 改配（如 stdio 改 http）
    expect(
      mcpServerUpdateSchema.safeParse({ transport: 'http', url: 'http://127.0.0.1:9000/mcp' }).success,
    ).toBe(true);
  });

  it('助手 enabledTools 接受 MCP 限定名，拒绝非法格式', () => {
    const withMcp = assistantCreateSchema.parse({
      name: 'a',
      enabledTools: ['current_time', 'mcp:filesystem:search_files'],
    });
    expect(withMcp.enabledTools).toContain('mcp:filesystem:search_files');
    expect(assistantCreateSchema.safeParse({ name: 'a', enabledTools: ['mcp:fs'] }).success).toBe(false);
    expect(assistantCreateSchema.safeParse({ name: 'a', enabledTools: ['bad name!'] }).success).toBe(false);
    // B-61：上限需容纳全部内置工具 + 一个 MCP 服务器（50）；旧上限 20 会静默截断
    expect(
      assistantCreateSchema.safeParse({ name: 'a', enabledTools: Array.from({ length: 24 }, (_, i) => `t${i}`) })
        .success,
    ).toBe(true);
    expect(
      assistantCreateSchema.safeParse({
        name: 'a',
        enabledTools: Array.from({ length: ASSISTANT_ENABLED_TOOLS_MAX }, (_, i) => `t${i}`),
      }).success,
    ).toBe(true);
    expect(
      assistantCreateSchema.safeParse({
        name: 'a',
        enabledTools: Array.from({ length: ASSISTANT_ENABLED_TOOLS_MAX + 1 }, (_, i) => `t${i}`),
      }).success,
    ).toBe(false);
  });

  it('命名空间工具名构建与解析往返', () => {
    const qualified = buildMcpToolName('filesystem', 'search_files');
    expect(qualified).toBe('mcp:filesystem:search_files');
    expect(isMcpToolName(qualified)).toBe(true);
    expect(isMcpToolName('current_time')).toBe(false);
    expect(parseMcpToolName(qualified)).toEqual({ serverName: 'filesystem', toolName: 'search_files' });
    // 非 mcp 前缀 / 段数不符 / 空段均不可解析
    expect(parseMcpToolName('current_time')).toBeNull();
    expect(parseMcpToolName('mcp:only-server')).toBeNull();
    expect(parseMcpToolName('mcp:fs:too:many')).toBeNull();
  });
});
