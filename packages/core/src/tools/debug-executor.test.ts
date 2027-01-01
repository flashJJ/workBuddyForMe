import { describe, expect, it, vi } from 'vitest';
import { debugExecuteTool } from './debug-executor';
import type { ToolRuntime, ResolvedTool } from './tool-runtime';
import { ToolArgError, type Tool } from './types';

function makeTool(overrides: Partial<Tool> = {}): Tool {
  return {
    name: 'echo',
    description: 'echo 工具',
    parameters: { type: 'object', properties: {} },
    permission: 'read',
    run: async () => ({ ok: true, output: 'echoed', summary: 'echoed' }),
    ...overrides,
  };
}

function makeRuntime(resolved: ResolvedTool | null, tool?: Tool): ToolRuntime {
  return {
    resolveTool: () => resolved,
    buildTools: () => new Map(tool ? [[tool.name, tool]] : []),
    buildToolsView: () => ({
      view: { session: 'chat', assistantId: null, allowedTools: [], entries: [], deniedTools: [], sourceFingerprint: '', effectiveCapability: {} as never, blockedTools: [] },
      map: new Map(tool ? [[tool.name, tool]] : []),
    }),
    createContext: () => ({ signal: undefined, knowledgeBaseIds: [], retrieve: async () => [] }),
    createDebugToolContext: (signal) => ({ signal, knowledgeBaseIds: [], retrieve: async () => [] }),
    listDebugTools: () => [],
  };
}

describe('debug-executor（v0.6 M4）', () => {
  it('工具不存在/未启用：返回 ok:false 与未启用提示', async () => {
    const runtime = makeRuntime(null);
    const result = await debugExecuteTool({ runtime, name: 'no_such', args: {} });
    expect(result.ok).toBe(false);
    expect(result.output).toContain('no_such');
    expect(result.summary).toBe('工具未启用');
  });

  it('内置工具正常执行：透传 output/summary', async () => {
    const tool = makeTool({ name: 'echo' });
    const runtime = makeRuntime({ tool, source: 'builtin' }, tool);
    const result = await debugExecuteTool({ runtime, name: 'echo', args: { x: 1 } });
    expect(result.ok).toBe(true);
    expect(result.output).toBe('echoed');
    expect(result.summary).toBe('echoed');
  });

  it('传入 signal 被转发到 ToolContext；中断时返回失败摘要', async () => {
    let capturedSignal: AbortSignal | undefined;
    const slowTool: Tool = {
      name: 'mcp:slow:fetch',
      description: '慢工具',
      parameters: { type: 'object', properties: {} },
      permission: 'read',
      run: async (_args, ctx) =>
        new Promise((_resolve, reject) => {
          capturedSignal = ctx.signal;
          ctx.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    };
    const runtime = makeRuntime({ tool: slowTool, source: 'mcp:slow' }, slowTool);
    const controller = new AbortController();
    const pending = debugExecuteTool({
      runtime,
      name: 'mcp:slow:fetch',
      args: {},
      signal: controller.signal,
    });
    controller.abort();
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(capturedSignal?.aborted).toBe(true);
    expect(result.summary).toBe('用户已中断');
  });

  it('参数错误：归一为 ok:false 文本，不抛出', async () => {
    const tool: Tool = {
      name: 'echo',
      description: '',
      parameters: { type: 'object', properties: {} },
      permission: 'read',
      run: async (raw) => {
        if (!raw || typeof raw !== 'object' || !('q' in raw)) {
          throw new ToolArgError('缺少 q');
        }
        return { ok: true, output: '', summary: '' };
      },
    };
    const runtime = makeRuntime({ tool, source: 'builtin' }, tool);
    const result = await debugExecuteTool({ runtime, name: 'echo', args: {} });
    expect(result.ok).toBe(false);
    expect(result.output).toContain('参数错误');
    expect(result.output).toContain('缺少 q');
  });

  it('v7.10 Task 0：桌面写工具在调试台一律拒绝且不调用底层 run', async () => {
    const run = vi.fn(async () => ({ ok: true, output: 'clicked', summary: '已点击' }));
    const desktopTool: Tool = {
      name: 'mouse_click',
      description: '点击',
      parameters: { type: 'object', properties: {} },
      permission: 'danger',
      run,
    };
    const runtime = makeRuntime({ tool: desktopTool, source: 'builtin' }, desktopTool);
    const result = await debugExecuteTool({ runtime, name: 'mouse_click', args: { x: 1, y: 2 } });
    expect(result.ok).toBe(false);
    expect(result.summary).toContain('desktop_write_disabled_entry');
    expect(result.output).toContain('debug_executor');
    expect(run).not.toHaveBeenCalled();
  });

  it('调用 runtime.resolveTool + createDebugToolContext', async () => {
    const tool = makeTool();
    const resolveSpy = vi.fn(() => ({ tool, source: 'builtin' } as ResolvedTool));
    const ctxSpy = vi.fn((signal?: AbortSignal) => ({
      signal,
      knowledgeBaseIds: [],
      retrieve: async () => [],
    }));
    const runtime: ToolRuntime = {
      resolveTool: resolveSpy,
      buildTools: () => new Map(),
      buildToolsView: () => ({
        view: { session: 'chat', assistantId: null, allowedTools: [], entries: [], deniedTools: [], sourceFingerprint: '', effectiveCapability: {} as never, blockedTools: [] },
        map: new Map(),
      }),
      createContext: () => ({ signal: undefined, knowledgeBaseIds: [], retrieve: async () => [] }),
      createDebugToolContext: ctxSpy,
      listDebugTools: () => [],
    };
    await debugExecuteTool({ runtime, name: 'echo', args: {} });
    expect(resolveSpy).toHaveBeenCalledWith('echo');
    expect(ctxSpy).toHaveBeenCalled();
  });

  it('SEC-03：MCP write/danger 工具在调试台被只读门拒绝，且写 debug_tool_executed 审计', async () => {
    const run = vi.fn(async () => ({ ok: true, output: 'wrote', summary: '已写入' }));
    const mcpWrite: Tool = {
      name: 'mcp:files:write_file',
      description: '写文件',
      parameters: { type: 'object', properties: {} },
      permission: 'write',
      run,
    };
    const audits: unknown[] = [];
    const runtime = makeRuntime({ tool: mcpWrite, source: 'mcp:files' }, mcpWrite);
    const result = await debugExecuteTool({
      runtime,
      name: 'mcp:files:write_file',
      args: { path: 'a.txt', content: 'x' },
      audit: { safeAppend: (input) => audits.push(input) },
    });
    expect(result.ok).toBe(false);
    expect(result.summary).toBe('debug_read_only');
    expect(result.output).toContain('debug_executor');
    expect(run).not.toHaveBeenCalled();
    expect(audits).toContainEqual(expect.objectContaining({
      kind: 'debug_tool_executed',
      actor: 'user',
      tool: 'mcp:files:write_file',
      decision: 'deny',
      reasonCode: 'debug_read_only',
    }));
    expect(JSON.stringify(audits)).not.toContain('a.txt');
    expect(JSON.stringify(audits)).not.toContain('content');
  });

  it('SEC-03：只读工具执行成功写 allow 审计，不记录参数正文', async () => {
    const tool = makeTool({ name: 'echo', permission: 'read' });
    const audits: unknown[] = [];
    const runtime = makeRuntime({ tool, source: 'builtin' }, tool);
    const result = await debugExecuteTool({
      runtime,
      name: 'echo',
      args: { secretArg: 'do-not-audit-this' },
      audit: { safeAppend: (input) => audits.push(input) },
    });
    expect(result.ok).toBe(true);
    expect(audits).toContainEqual(expect.objectContaining({
      kind: 'debug_tool_executed',
      tool: 'echo',
      decision: 'allow',
      reasonCode: 'debug_read_only',
    }));
    expect(JSON.stringify(audits)).not.toContain('do-not-audit-this');
  });
});
