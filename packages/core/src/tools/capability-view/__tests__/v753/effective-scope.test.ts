import { describe, expect, it } from 'vitest';
import type { Assistant, SkillInfo } from '@wbfm/shared/types';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../../../services/base/deps';
import { compileSessionCapabilityView } from '../../compile';
import { assistantCapabilityOf } from '../../model';
import {
  buildRuntimeEffectiveCapability,
  collectCapabilityRuntime,
  readCapabilityScopeFromDb,
} from '../../runtime-scope';

const skillInfo = (name: string, enabled: boolean, allowedTools: string[] = []): SkillInfo => ({
  id: `id-${name}`,
  name,
  enabled,
  sourcePath: `/skills/${name}`,
  exists: true,
  error: null,
  manifest: enabled
    ? {
        name,
        description: `${name} desc`,
        version: '1.0.0',
        permissions: [],
        promptTemplates: [],
        allowedTools,
        examples: [],
      }
    : null,
});

function fakeDeps(db: ReturnType<typeof createDatabase>): ServiceDeps {
  return {
    db,
    skills: {
      list: () => [
        skillInfo('s-enabled', true, ['todo_write']),
        skillInfo('s-disabled', false),
        skillInfo('s-other', true),
      ],
    },
    mcp: {
      getTools: () => [
        {
          serverName: 'ok-server',
          name: 'ping',
          qualifiedName: 'mcp:ok-server:ping',
          description: '',
          inputSchema: {},
        },
      ],
      getServerInfos: () => [
        { id: 'm1', name: 'ok-server', enabled: true, status: 'connected', toolCount: 1 },
        { id: 'm2', name: 'down-server', enabled: true, status: 'disconnected', toolCount: 0 },
      ],
    },
  } as unknown as ServiceDeps;
}

describe('v7.53 运行时能力作用域与设置 KV', () => {
  const setup = () => {
    const db = createDatabase(':memory:');
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultSkillNames: ['s-enabled', 's-disabled'],
      globalDefaultToolNames: ['current_time', 'ghost_tool'],
      globalDefaultMcpServerNames: ['ok-server', 'down-server'],
      assistantCapabilityScopes: {
        'asst-inherit': { tools: 'inherit', skills: 'inherit' },
      },
      projectCapabilityScopes: {
        'proj-1': { allowedTools: ['current_time'] },
      },
    });
    return { db, deps: fakeDeps(db) };
  };

  it('readCapabilityScopeFromDb：读取并钳制全局默认/助手三态/项目收紧；缺省 db 安全回落', () => {
    const { db } = setup();
    const scope = readCapabilityScopeFromDb(db);
    expect(scope.globalDefaults.skillNames).toEqual(['s-enabled', 's-disabled']);
    expect(scope.assistantScopes['asst-inherit']).toEqual({ tools: 'inherit', skills: 'inherit' });
    expect(scope.projectScopes['proj-1']).toEqual({ allowedTools: ['current_time'] });
    expect(readCapabilityScopeFromDb(undefined).globalDefaults.toolNames).toEqual([]);
    db.close();
  });

  it('collectCapabilityRuntime：汇总技能启停/技能工具/MCP 连接状态/内置工具候选', () => {
    const { db, deps } = setup();
    const snapshot = collectCapabilityRuntime(deps);
    expect(snapshot.enabledSkillNames).toEqual(['s-enabled', 's-other']);
    expect(snapshot.knownSkillNames).toEqual(['s-enabled', 's-disabled', 's-other']);
    expect(snapshot.skillTools['s-enabled']).toEqual(['todo_write']);
    expect(snapshot.mcpServerStatus['ok-server']).toMatchObject({ available: true });
    expect(snapshot.mcpServerStatus['down-server']).toMatchObject({
      available: false,
      reasonCode: 'mcp_disconnected',
    });
    expect(snapshot.toolCandidates.some((c) => c.name === 'mcp:ok-server:ping' && c.available)).toBe(true);
    db.close();
  });

  it('inherit 三态：继承全局默认技能/工具/MCP；全局禁用、工具不可解析与 MCP 断开逐项给原因', () => {
    const { db, deps } = setup();
    const assistant = {
      id: 'asst-inherit',
      enabledTools: [],
      skillNames: [],
      knowledgeBaseIds: ['kb-1'],
      memoryEnabled: false,
    } as unknown as Assistant;
    const view = buildRuntimeEffectiveCapability(deps, assistant, {
      session: 'chat',
      canResolveTool: (name) => name === 'current_time',
    });
    expect(view.skills.mode).toBe('inherit');
    expect(view.skills.available).toEqual(['s-enabled']);
    expect(view.skills.items.find((i) => i.id === 's-disabled')).toMatchObject({
      available: false,
      reasonCode: 'global_not_enabled',
    });
    expect(view.tools.mode).toBe('inherit');
    expect(view.tools.available).toEqual([
      'current_time',
      'mcp:ok-server:ping',
      'todo_write',
      'knowledge_search',
    ]);
    expect(view.tools.items.find((i) => i.id === 'ghost_tool')?.reasonCode).toBe(
      'tool_unresolvable',
    );
    expect(view.tools.items.find((i) => i.id === 'mcp:down-server')).toMatchObject({
      available: false,
      reasonCode: 'mcp_disconnected',
    });
    db.close();
  });

  it('项目收紧：白名单只缩小有效工具（含派生 knowledge_search/MCP），且不能授予助手未选工具', () => {
    const { db, deps } = setup();
    const assistant = {
      id: 'asst-inherit',
      enabledTools: [],
      skillNames: [],
      knowledgeBaseIds: ['kb-1'],
      memoryEnabled: false,
    } as unknown as Assistant;
    const view = buildRuntimeEffectiveCapability(deps, assistant, {
      session: 'chat',
      projectId: 'proj-1',
      canResolveTool: (name) => name === 'current_time',
    });
    expect(view.tools.available).toEqual(['current_time']);
    expect(view.tools.items.find((i) => i.id === 'knowledge_search')?.reasonCode).toBe(
      'project_excluded',
    );
    expect(view.tools.items.find((i) => i.id === 'mcp:ok-server:ping')?.reasonCode).toBe(
      'project_excluded',
    );
    expect(view.tools.items.some((i) => i.id === 'mouse_click')).toBe(false);
    db.close();
  });

  it('模型不支持工具：配置工具全被拦为 model_no_tools 且 allowedTools 为空', () => {
    const { db, deps } = setup();
    const assistant = {
      id: 'asst-inherit',
      enabledTools: [],
      skillNames: [],
      knowledgeBaseIds: ['kb-1'],
      memoryEnabled: false,
    } as unknown as Assistant;
    const effective = buildRuntimeEffectiveCapability(deps, assistant, {
      session: 'chat',
      supportsTools: false,
      canResolveTool: () => false,
    });
    const view = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(assistant),
      supportsTools: false,
      effectiveCapability: effective,
    });
    expect(view.allowedTools).toEqual([]);
    expect(view.blockedTools.length).toBeGreaterThan(0);
    expect(view.blockedTools.every((item) => item.reasonCode === 'model_no_tools')).toBe(true);
    db.close();
  });
});
