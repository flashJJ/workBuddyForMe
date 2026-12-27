// @vitest-environment jsdom
import type * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { ProjectSummary } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ASSISTANT } from '../test-fixtures';
import { ChatHeader } from '../chat-header';

const workingDirResponse = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiGet: (path: string, ...args: unknown[]) =>
      path.endsWith('/working-directory')
        ? workingDirResponse(path)
        : (actual.apiGet as (...input: unknown[]) => unknown)(path, ...args),
  };
});

afterEach(() => workingDirResponse.mockReset());

const PROJECT: ProjectSummary = {
  id: 'p1',
  name: '论文',
  emoji: '📚',
  color: null,
  description: '',
  instructions: '只用项目资料',
  defaultAssistantId: 'a1',
  knowledgeBaseIds: ['kb1'],
  workingDirectory: null,
  pinned: false,
  archivedAt: null,
  conversationCount: 1,
  lastMessageAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

function renderHeader(overrides: Partial<React.ComponentProps<typeof ChatHeader>> = {}) {
  const props: React.ComponentProps<typeof ChatHeader> = {
    assistants: [ASSISTANT],
    assistantId: 'a1',
    currentAssistant: ASSISTANT,
    currentConversation: null,
    onAssistantChange: vi.fn(),
    onShowSummary: vi.fn(),
    onShare: vi.fn(),
    onShowBudget: vi.fn(),
    onOpenDirector: vi.fn(),
    onExitPetChat: vi.fn(),
    ...overrides,
  };
  return renderWithProviders(<ChatHeader {...props} />);
}

describe('ChatHeader · 项目上下文条', () => {
  it('展示当前项目、有效知识库、默认助手、项目约定标记与工作目录，并可编辑/移动', () => {
    const onEditProject = vi.fn();
    const onMoveProject = vi.fn();
    renderHeader({
      project: PROJECT,
      projectContext: {
        knowledgeBaseNames: ['产品库', '助手库'],
        knowledgeBases: [
          { id: 'kb1', name: '产品库', source: 'project' },
          { id: 'kb2', name: '助手库', source: 'assistant' },
        ],
        projectKnowledgeBaseIds: ['kb1'],
        defaultAssistantName: '写作助手',
        hasInstructions: true,
        workingDirectory: '/home/alice/proj',
      },
      onEditProject,
      onMoveProject,
    });

    expect(screen.getByTestId('chat-project-open')).toHaveTextContent('📚 论文');
    expect(screen.getByTestId('project-context-kb')).toHaveTextContent('知识库：产品库、助手库');
    expect(screen.getByTestId('chat-capability-summary')).toHaveTextContent(
      '知识库 2（全局 0 · 助手 1 · 项目 1）',
    );
    expect(screen.getByTestId('project-context-assistant')).toHaveTextContent('默认助手：写作助手');
    expect(screen.getByTestId('project-context-instructions')).toHaveTextContent('项目约定已设');
    const workDir = screen.getByTestId('project-context-working-dir');
    expect(workDir).toHaveTextContent('工作目录：/home/…/proj');
    expect(workDir).toHaveAttribute('title', '/home/alice/proj');
    const move = screen.getByTestId('chat-project-move');
    expect(move).toHaveTextContent('移动到项目');

    fireEvent.click(screen.getByTestId('chat-project-open'));
    expect(onEditProject).toHaveBeenCalledTimes(1);
    fireEvent.click(move);
    expect(onMoveProject).toHaveBeenCalledTimes(1);
  });

  it('未分组：显示未分组文案、未绑定知识库与归入项目入口，不显示工作目录', () => {
    renderHeader({
      project: null,
      projectContext: {
        knowledgeBaseNames: [],
        knowledgeBases: [],
        projectKnowledgeBaseIds: [],
        defaultAssistantName: null,
        hasInstructions: false,
        workingDirectory: null,
      },
      onEditProject: vi.fn(),
      onMoveProject: vi.fn(),
    });

    expect(screen.getByTestId('chat-project-ungrouped')).toHaveTextContent('未分组');
    expect(screen.queryByTestId('chat-project-open')).toBeNull();
    expect(screen.getByTestId('project-context-kb')).toHaveTextContent('未绑定知识库');
    expect(screen.queryByTestId('project-context-assistant')).toBeNull();
    expect(screen.queryByTestId('project-context-instructions')).toBeNull();
    expect(screen.queryByTestId('project-context-working-dir')).toBeNull();
    expect(screen.getByTestId('chat-project-move')).toHaveTextContent('归入项目');
  });

  it('v7.42 M3：已绑定工作目录不可用时显示原因提示', async () => {
    workingDirResponse.mockResolvedValueOnce({
      workingDirectory: '/missing/dir',
      available: false,
      reason: 'missing',
    });
    renderHeader({
      project: { ...PROJECT, workingDirectory: '/missing/dir' },
      projectContext: {
        knowledgeBaseNames: [],
        knowledgeBases: [],
        projectKnowledgeBaseIds: [],
        defaultAssistantName: null,
        hasInstructions: false,
        workingDirectory: '/missing/dir',
      },
      onEditProject: vi.fn(),
      onMoveProject: vi.fn(),
    });

    const warning = await screen.findByTestId('project-context-working-dir-warning');
    expect(warning).toHaveTextContent('工作目录不可用：目录不存在或已移动');
    expect(
      workingDirResponse.mock.calls.some(([path]) => path === '/api/projects/p1/working-directory'),
    ).toBe(true);
  });

  it('私聊模式不渲染项目上下文条', () => {
    renderHeader({
      petMode: true,
      project: PROJECT,
      projectContext: {
        knowledgeBaseNames: ['产品库'],
        knowledgeBases: [{ id: 'kb1', name: '产品库', source: 'project' }],
        projectKnowledgeBaseIds: ['kb1'],
        defaultAssistantName: null,
        hasInstructions: true,
        workingDirectory: null,
      },
      onEditProject: vi.fn(),
      onMoveProject: vi.fn(),
    });
    expect(screen.getByTestId('chat-pet-header')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-project-bar')).toBeNull();
  });

  it('v7.56/v7.59 指挥模式（kind=ops）：显示配置代办与写入确认标识，不显示工作能力摘要', () => {
    renderHeader({
      currentConversation: {
        id: 'c-ops',
        assistantId: 'a1',
        title: '指挥模式',
        lastMessageAt: null,
        summary: null,
        summaryTurns: 0,
        modelId: null,
        kind: 'ops',
        projectId: null,
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
      },
    });
    expect(screen.getByTestId('chat-ops-mode-summary')).toHaveTextContent('指挥模式 · 配置代办（写入先预览确认');
    expect(screen.queryByTestId('chat-capability-summary')).toBeNull();
    expect(screen.queryByTestId('chat-project-bar')).toBeNull();
    expect(screen.queryByTestId('chat-project-move')).toBeNull();
  });

  it('真机回归修复：指挥模式即使传了项目上下文也不渲染项目上下文条与归入项目入口', () => {
    renderHeader({
      currentConversation: {
        id: 'c-ops',
        assistantId: 'a1',
        title: '指挥模式',
        lastMessageAt: null,
        summary: null,
        summaryTurns: 0,
        modelId: null,
        kind: 'ops',
        projectId: null,
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
      },
      project: PROJECT,
      projectContext: {
        knowledgeBaseNames: ['产品库'],
        knowledgeBases: [{ id: 'kb1', name: '产品库', source: 'project' }],
        projectKnowledgeBaseIds: ['kb1'],
        defaultAssistantName: null,
        hasInstructions: true,
        workingDirectory: null,
      },
      onEditProject: vi.fn(),
      onMoveProject: vi.fn(),
    });
    expect(screen.getByTestId('chat-ops-mode-summary')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-project-bar')).toBeNull();
    expect(screen.queryByTestId('chat-project-move')).toBeNull();
  });
});
