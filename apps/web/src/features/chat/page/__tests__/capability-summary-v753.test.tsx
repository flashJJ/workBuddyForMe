// @vitest-environment jsdom
import type * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { ASSISTANT } from '../test-fixtures';
import { CapabilitySummary } from '../header/capability-summary';

const mockData = vi.hoisted(() => ({
  settings: undefined as unknown,
  skills: [] as unknown[],
  mcpServers: [] as unknown[],
  mcpTools: [] as unknown[],
}));

vi.mock('@/lib/hooks/capability', () => ({
  useSkills: () => ({ data: mockData.skills }),
  useMcpServers: () => ({ data: mockData.mcpServers }),
  useMcpTools: () => ({ data: mockData.mcpTools }),
}));
vi.mock('@/lib/hooks/provider', () => ({
  useSettings: () => ({ data: mockData.settings }),
}));

afterEach(() => {
  mockData.settings = undefined;
  mockData.skills = [];
  mockData.mcpServers = [];
  mockData.mcpTools = [];
});

const SKILLS = [
  {
    id: 's1',
    name: 'skill-a',
    enabled: true,
    sourcePath: '/skills/skill-a',
    exists: true,
    error: null,
    manifest: { name: 'skill-a', allowedTools: ['todo_write'] },
  },
  {
    id: 's2',
    name: 'skill-b',
    enabled: true,
    sourcePath: '/skills/skill-b',
    exists: true,
    error: null,
    manifest: { name: 'skill-b', allowedTools: [] },
  },
];

describe('v7.53 顶栏能力摘要：EffectiveCapabilityView 同源', () => {
  it('展示生效模型、有效知识库来源、有效技能/工具数与被拦原因', () => {
    mockData.settings = {
      globalDefaultKnowledgeBaseIds: [],
      globalDefaultSkillNames: ['skill-a', 'ghost-skill'],
      globalDefaultToolNames: ['web_search'],
      globalDefaultMcpServerNames: [],
      assistantCapabilityScopes: { [ASSISTANT.id]: { tools: 'selected' } },
      projectCapabilityScopes: {},
    };
    mockData.skills = SKILLS;
    mockData.mcpServers = [
      {
        id: 'm1',
        name: 'remote',
        enabled: true,
        status: 'disconnected',
        statusDetail: null,
        toolCount: 0,
      },
    ];
    mockData.mcpTools = [];

    renderWithProviders(
      <CapabilitySummary
        assistant={
          {
            ...ASSISTANT,
            modelId: 'model-assistant',
            enabledTools: ['current_time', 'mcp:remote:call'],
            skillNames: [],
            knowledgeBaseIds: ['kb-a'],
          } as never
        }
        knowledgeBases={[
          { id: 'kb-a', name: '助手库', source: 'assistant' },
          { id: 'kb-g', name: '全局库', source: 'global' },
        ]}
        projectId="p-1"
        effectiveModelId="model-conv"
      />,
    );
    const node = screen.getByTestId('chat-capability-summary');
    expect(node).toHaveTextContent('模型：model-conv');
    expect(node).toHaveTextContent('知识库 2（全局 1 · 助手 1 · 项目 0）');
    expect(node).toHaveTextContent('技能 1（全局）');
    expect(node).toHaveTextContent('工具 3');
    expect(node).toHaveTextContent('拦截 2（MCP 服务器断开 · 助手未选）');
  });

  it('项目收紧：排除项标 project_excluded 且不授予助手未选工具', () => {
    mockData.settings = {
      globalDefaultKnowledgeBaseIds: [],
      globalDefaultSkillNames: [],
      globalDefaultToolNames: [],
      globalDefaultMcpServerNames: [],
      assistantCapabilityScopes: {},
      projectCapabilityScopes: { 'p-1': { allowedTools: ['current_time'] } },
    };
    mockData.skills = SKILLS;
    mockData.mcpServers = [];
    mockData.mcpTools = [];

    renderWithProviders(
      <CapabilitySummary
        assistant={
          {
            ...ASSISTANT,
            modelId: null,
            enabledTools: ['current_time', 'web_search'],
            skillNames: [],
            knowledgeBaseIds: ['kb-a'],
          } as never
        }
        knowledgeBases={[{ id: 'kb-a', name: '助手库', source: 'assistant' }]}
        projectId="p-1"
      />,
    );
    const node = screen.getByTestId('chat-capability-summary');
    expect(node).toHaveTextContent('模型：跟随默认');
    expect(node).toHaveTextContent('工具 1');
    expect(node).toHaveTextContent('拦截 3（项目排除 ×3）');
  });
});
