import { describe, expect, it } from 'vitest';
import type { ArtifactRef, Assistant } from '@wbfm/shared/types';
import type { ServiceDeps } from '../services/base/deps';
import { createToolRuntime } from './tool-runtime';
import { toToolDefinitions } from './types';
import type { Tool, ToolContext } from './types';

function assistantWith(
  enabledTools: Assistant['enabledTools'],
  knowledgeBaseIds: string[] = [],
) {
  return {
    enabledTools,
    knowledgeBaseIds,
  } as Assistant;
}

const deps = {} as ServiceDeps;
const runtime = createToolRuntime(deps);

describe('工具运行时白名单', () => {
  it('按助手白名单构造工具，未授权的工具不下发', () => {
    const map = runtime.buildTools(
      assistantWith(['current_time', 'fetch_webpage']),
      true,
    );
    expect([...map.keys()].sort()).toEqual(['current_time', 'fetch_webpage', 'read_fetched']);
  });

  it('模型不支持工具调用时一律返回空映射', () => {
    const map = runtime.buildTools(assistantWith(['current_time']), false);
    expect(map.size).toBe(0);
  });

  it('白名单为空时返回空映射', () => {
    const map = runtime.buildTools(assistantWith([]), true);
    expect(map.size).toBe(0);
  });

  it('toToolDefinitions 输出 OpenAI function 声明', () => {
    const map = runtime.buildTools(assistantWith(['current_time']), true);
    const defs = toToolDefinitions([...map.values()]);
    expect(defs).toEqual([
      {
        type: 'function',
        function: {
          name: 'current_time',
          description: expect.stringContaining('当前'),
          parameters: expect.any(Object),
        },
      },
    ]);
  });

  it('记忆开启时注入 story_recall，上下文只使用可信助手身份', async () => {
    const assistant = { ...assistantWith([]), id: 'asst-story', memoryEnabled: true } as Assistant;
    const map = runtime.buildTools(assistant, true);
    expect(map.get('story_recall')?.permission).toBe('read');
    const ctx = runtime.createContext(assistant);
    expect(ctx.assistantId).toBe('asst-story');
    const result = await map.get('story_recall')!.run({ assistantId: 'other' }, ctx);
    expect(result.ok).toBe(false);
    expect(result.summary).toContain('参数');
    const disabled = runtime.buildTools(
      { ...assistant, memoryEnabled: false } as Assistant, true,
    );
    expect(disabled.has('story_recall')).toBe(false);
  });

  it('createContext 透传知识库绑定与中断信号', () => {
    const controller = new AbortController();
    const ctx = runtime.createContext(assistantWith([], ['kb-9']), controller.signal);
    expect(ctx.knowledgeBaseIds).toEqual(['kb-9']);
    expect(ctx.signal).toBe(controller.signal);
    expect(typeof ctx.retrieve).toBe('function');
  });

  it('listDebugTools 返回 34 个内置工具，每个含 source/permission/description/parameters', () => {
    const list = runtime.listDebugTools();
    expect(list.map((t) => t.name).sort()).toEqual([
      'app_launch',
      'artifact_write',
      'browser_click',
      'browser_close',
      'browser_open',
      'browser_read',
      'browser_snapshot',
      'browser_type',
      'capability_install',
      'capability_list',
      'capability_search',
      'current_time',
      'diagram_render',
      'fetch_webpage',
      'keyboard_press',
      'keyboard_type',
      'knowledge_search',
      'mouse_click',
      'mouse_move',
      'mouse_scroll',
      'pet_act',
      'pet_capabilities',
      'pet_perform',
      'pet_prop',
      'pet_say',
      'pet_stage',
      'read_fetched',
      'screen_snapshot',
      'story_recall',
      'todo_write',
      'uia_list',
      'web_search',
      'window_focus',
      'window_list',
    ]);
    for (const info of list) {
      expect(info.source).toBe('builtin');
      expect(info.description).toBeTruthy();
      expect(info.inputSchema).toBeTypeOf('object');
      expect(info.permissions.length).toBeGreaterThan(0);
    }
    // fetch_webpage 与 web_search 同为 read；screen_snapshot 标 read
    const fetch = list.find((t) => t.name === 'fetch_webpage');
    expect(fetch?.permissions).toEqual(['read']);
    const snapshot = list.find((t) => t.name === 'screen_snapshot');
    expect(snapshot?.permissions).toEqual(['read']);
    // M2 键鼠 danger；窗口列举 read
    expect(list.find((t) => t.name === 'mouse_click')?.permissions).toEqual(['danger']);
    expect(list.find((t) => t.name === 'window_list')?.permissions).toEqual(['read']);
  });

  it('createDebugToolContext 不绑知识库，retrieve 返回空数组', async () => {
    const controller = new AbortController();
    const ctx = runtime.createDebugToolContext(controller.signal);
    expect(ctx.knowledgeBaseIds).toEqual([]);
    expect(ctx.signal).toBe(controller.signal);
    await expect(ctx.retrieve('q', 5)).resolves.toEqual([]);
  });
});

describe('单轮产物限流（v2.30）', () => {
  function makeRuntime(saved: string[], failFirst = false) {
    let calls = 0;
    const artifacts = {
      saveArtifact: (input: { title: string; content: string }): ArtifactRef => {
        calls += 1;
        if (failFirst && calls === 1) throw new Error('磁盘写入失败');
        const byteSize = Buffer.byteLength(input.content, 'utf8');
        saved.push(input.title);
        return {
          attachmentId: `a-${calls}`,
          title: input.title,
          filename: `${input.title}.md`,
          format: 'md',
          mimeType: 'text/markdown',
          byteSize,
        };
      },
    } as unknown as NonNullable<ServiceDeps['artifacts']>;
    return createToolRuntime({ ...deps, artifacts });
  }

  const write = (ctx: ToolContext, title: string, content = 'x') =>
    ctx.writeArtifact!({ title, filename: title, format: 'md', content });

  it('第 7 个产物被拒绝且不落盘', () => {
    const saved: string[] = [];
    const ctx = makeRuntime(saved).createContext(assistantWith([]));
    for (let i = 0; i < 6; i += 1) write(ctx, `t${i}`);
    expect(() => write(ctx, 't6')).toThrow('本轮产物已达上限（6 个）');
    expect(saved).toHaveLength(6);
  });

  it('累计超过 8MB 被拒绝且不落盘', () => {
    const saved: string[] = [];
    const ctx = makeRuntime(saved).createContext(assistantWith([]));
    const fourMb = 'x'.repeat(4 * 1024 * 1024);
    write(ctx, 'a', fourMb);
    write(ctx, 'b', fourMb);
    expect(() => write(ctx, 'c')).toThrow('本轮产物总大小已达上限（8MB）');
    expect(saved).toEqual(['a', 'b']);
  });

  it('保存失败不计数，后续仍可写满配额', () => {
    const saved: string[] = [];
    const ctx = makeRuntime(saved, true).createContext(assistantWith([]));
    expect(() => write(ctx, 'fail')).toThrow('磁盘写入失败');
    for (let i = 0; i < 6; i += 1) write(ctx, `t${i}`);
    expect(saved).toHaveLength(6);
  });
});

describe('v2.17 能力目录上下文与下一轮绑定', () => {
  const catalog = {
    search: () => [],
    install: () => {
      throw new Error('本用例不触发安装');
    },
  } as unknown as NonNullable<ServiceDeps['capabilityCatalog']>;

  it('装配目录后暴露检索/安装回调与助手 id', () => {
    const ctx = createToolRuntime({ ...deps, capabilityCatalog: catalog }).createContext(
      { ...assistantWith([]), id: 'asst-1', name: '助手' } as Assistant,
    );
    expect(ctx.assistantId).toBe('asst-1');
    expect(ctx.searchCapabilities).toBeTypeOf('function');
    expect(ctx.installCapability).toBeTypeOf('function');
    expect(ctx.bindTools).toBeUndefined();
  });

  it('安装后只绑定只读工具，write/danger 跳过并回写白名单', () => {
    const bound: Array<{ assistantId: string; enabledTools: string[] }> = [];
    const boundRuntime = createToolRuntime({
      ...deps,
      capabilityCatalog: catalog,
      bindAssistantTools: (assistantId, enabledTools) => {
        bound.push({ assistantId, enabledTools });
      },
    });
    const assistant = {
      ...assistantWith(['current_time']),
      id: 'asst-2',
      name: '助手',
    } as Assistant;
    const ctx = boundRuntime.createContext(assistant);
    const result = ctx.bindTools!(['current_time', 'mouse_click', 'capability_search']);
    expect(result).toEqual({ added: ['capability_search'], skipped: ['mouse_click'] });
    expect(bound).toEqual([
      { assistantId: 'asst-2', enabledTools: ['current_time', 'capability_search'] },
    ]);
    // 同一轮第二次安装不清空前一次新增
    const second = ctx.bindTools!(['web_search']);
    expect(second).toEqual({ added: ['web_search'], skipped: [] });
    expect(bound[1]?.enabledTools).toEqual([
      'current_time',
      'capability_search',
      'web_search',
    ]);
  });

  it('回写后的白名单在下一轮 buildTools 生效', () => {
    const assistant = {
      ...assistantWith(['current_time']),
      id: 'asst-3',
      name: '助手',
    } as Assistant;
    const nextTurn = { ...assistant, enabledTools: ['current_time', 'capability_search'] };
    const map = runtime.buildTools(nextTurn, true);
    expect([...map.keys()].sort()).toEqual(['capability_search', 'current_time']);
  });
});

describe('工具运行时第三来源：flow 工具（v0.8 M1）', () => {
  const flowTool: Tool = {
    name: 'flow:wf-123',
    description: '已发布工作流',
    parameters: { type: 'object' },
    permission: 'read',
    async run() {
      return { ok: true, output: 'done', summary: 'ran' };
    },
  };

  it('flow:<id> 经 deps.flowToolResolver 解析，来源标记为 flow', () => {
    const runtimeWithFlow = createToolRuntime({
      ...deps,
      flowToolResolver: (workflowId) => (workflowId === 'wf-123' ? flowTool : null),
    });
    const resolved = runtimeWithFlow.resolveTool('flow:wf-123');
    expect(resolved?.tool).toBe(flowTool);
    expect(resolved?.source).toBe('flow');
  });

  it('未注册 resolver / 工作流不存在时返回 null（不影响内置与 MCP 解析）', () => {
    expect(runtime.resolveTool('flow:anything')).toBeNull();
    const runtimeMissing = createToolRuntime({
      ...deps,
      flowToolResolver: () => null,
    });
    expect(runtimeMissing.resolveTool('flow:x')).toBeNull();
    // 内置工具解析不受影响
    expect(runtimeMissing.resolveTool('current_time')?.source).toBe('builtin');
  });

  it('flow 工具可进入助手白名单并下发为 function 声明', () => {
    const runtimeWithFlow = createToolRuntime({
      ...deps,
      flowToolResolver: () => flowTool,
    });
    const map = runtimeWithFlow.buildTools(assistantWith(['flow:wf-123']), true);
    expect([...map.keys()]).toEqual(['flow:wf-123']);
    expect(toToolDefinitions([...map.values()])[0]?.function.name).toBe('flow:wf-123');
  });

  it('includeFlows=false（轻量回合）不下发已发布流程工具', () => {
    const runtimeWithFlows = createToolRuntime({
      ...deps,
      flowToolLister: () => [flowTool],
    });
    const full = runtimeWithFlows.buildTools(assistantWith(['current_time']), true);
    expect([...full.keys()].sort()).toEqual(['current_time', 'flow:wf-123']);
    const lean = runtimeWithFlows.buildTools(assistantWith(['current_time']), true, {
      includeFlows: false,
    });
    expect([...lean.keys()]).toEqual(['current_time']);
  });
});
