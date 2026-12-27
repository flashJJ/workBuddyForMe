// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  Assistant,
  Conversation,
  KnowledgeBase,
  ProjectSummary,
  ProjectWorkingDirectoryEntries,
  ProjectWorkingDirectoryStatus,
} from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ProjectOverviewDialog } from '../project-overview-dialog';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
const apiPatch = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet, apiPost, apiPatch, apiDelete };
});

const PROJECT: ProjectSummary = {
  id: 'p1',
  name: '论文',
  emoji: '📚',
  color: null,
  description: '毕业设计项目',
  instructions: '先查资料再回答',
  defaultAssistantId: 'a1',
  knowledgeBaseIds: ['kb1'],
  workingDirectory: null,
  pinned: false,
  archivedAt: null,
  conversationCount: 2,
  lastMessageAt: '2026-12-26T10:00:00.000Z',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

const ASSISTANTS = [{ id: 'a1', name: '通用助手', emoji: '🤖' }] as unknown as Assistant[];
const KNOWLEDGE_BASES = [{ id: 'kb1', name: '产品库' }] as unknown as KnowledgeBase[];

const CONVERSATIONS: Conversation[] = [
  {
    id: 'c1',
    assistantId: 'a1',
    title: '论文第三章',
    projectId: 'p1',
    summary: null,
    summaryTurns: 0,
    modelId: null,
    lastMessageAt: '2026-12-26T10:00:00.000Z',
    createdAt: '2026-12-25T10:00:00.000Z',
    updatedAt: '2026-12-26T10:00:00.000Z',
  },
  {
    id: 'c2',
    assistantId: 'a1',
    title: '其他项目会话',
    projectId: 'p2',
    summary: null,
    summaryTurns: 0,
    modelId: null,
    lastMessageAt: null,
    createdAt: '2026-12-24T10:00:00.000Z',
    updatedAt: '2026-12-24T10:00:00.000Z',
  },
];

afterEach(() => vi.clearAllMocks());

describe('v7.45 ProjectOverviewDialog', () => {
  it('只读展示项目上下文 / 知识库 / 默认助手 / 最近会话，并可跳转会话或编辑项目', async () => {
    apiGet.mockRejectedValue(new Error('unexpected'));
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onEditProject = vi.fn();
    const onSelectConversation = vi.fn();
    renderWithProviders(
      <ProjectOverviewDialog
        open
        project={PROJECT}
        conversations={CONVERSATIONS}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={onOpenChange}
        onEditProject={onEditProject}
        onSelectConversation={onSelectConversation}
      />,
    );

    expect(screen.getByTestId('project-overview-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('project-overview-description')).toHaveTextContent('毕业设计项目');
    expect(screen.getByTestId('project-overview-instructions')).toHaveTextContent('先查资料再回答');
    expect(screen.getByTestId('project-overview-assistant')).toHaveTextContent('通用助手');
    expect(screen.getByTestId('project-overview-kb')).toHaveTextContent('产品库');
    expect(screen.getByTestId('project-overview-effective-kb-kb1')).toHaveTextContent('产品库（项目）');
    expect(screen.getByTestId('project-overview-effective-kb-kb1')).toHaveAttribute('data-source', 'project');
    expect(screen.getByTestId('project-overview-count')).toHaveTextContent('2 个对话');
    expect(screen.getByTestId('project-overview-conversation-c1')).toHaveTextContent('论文第三章');
    expect(screen.queryByTestId('project-overview-conversation-c2')).toBeNull();
    expect(apiGet).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('project-overview-conversation-c1'));
    expect(onSelectConversation).toHaveBeenCalledWith('c1');

    await user.click(screen.getByTestId('project-overview-edit'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onEditProject).toHaveBeenCalledWith(PROJECT);
    expect(apiPost).not.toHaveBeenCalled();
    expect(apiPatch).not.toHaveBeenCalled();
    expect(apiDelete).not.toHaveBeenCalled();
  });

  it('v7.52 有效知识库：区分项目绑定与全局默认/助手/项目来源，并过滤缺失库', async () => {
    apiGet.mockRejectedValue(new Error('unexpected'));
    renderWithProviders(
      <ProjectOverviewDialog
        open
        project={{ ...PROJECT, knowledgeBaseIds: ['kb1', 'kb-gone'] }}
        conversations={CONVERSATIONS}
        assistants={ASSISTANTS}
        knowledgeBases={[
          { id: 'kb1', name: '产品库' },
          { id: 'kb2', name: '助手库' },
          { id: 'kb3', name: '全局库' },
        ] as unknown as KnowledgeBase[]}
        assistant={{ knowledgeBaseIds: ['kb2', 'kb-gone2'] }}
        globalDefaultKnowledgeBaseIds={['kb3', 'kb-missing']}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId('project-overview-kb')).toHaveTextContent('产品库');
    expect(screen.getByTestId('project-overview-kb')).not.toHaveTextContent('助手库');
    expect(screen.getByTestId('project-overview-effective-kb')).toHaveTextContent(
      '产品库（项目）、助手库（助手）、全局库（全局默认）',
    );
    expect(screen.getByTestId('project-overview-effective-kb-kb1')).toHaveAttribute('data-source', 'project');
    expect(screen.getByTestId('project-overview-effective-kb-kb2')).toHaveAttribute('data-source', 'assistant');
    expect(screen.getByTestId('project-overview-effective-kb-kb3')).toHaveAttribute('data-source', 'global');
  });

  it('绑定工作目录时只读查询可用性并展示不可用原因', async () => {
    const status: ProjectWorkingDirectoryStatus = {
      workingDirectory: 'D:\\work\\demo',
      available: false,
      reason: 'missing',
    };
    apiGet.mockResolvedValueOnce(status);
    renderWithProviders(
      <ProjectOverviewDialog
        open
        project={{ ...PROJECT, workingDirectory: 'D:\\work\\demo' }}
        conversations={CONVERSATIONS}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId('project-overview-working-dir')).toHaveTextContent('D:\\…\\demo');
    expect(await screen.findByTestId('project-overview-working-dir-unavailable')).toHaveTextContent(
      '目录不可用：目录不存在或已移动',
    );
    await waitFor(() =>
      expect(apiGet).toHaveBeenCalledWith('/api/projects/p1/working-directory'),
    );
    expect(screen.queryByTestId('project-overview-working-dir-preview')).toBeNull();
  });

  it('目录可用时点击「查看目录条目」后才请求并只读展示顶层条目', async () => {
    const status: ProjectWorkingDirectoryStatus = {
      workingDirectory: 'D:\\work\\demo',
      available: true,
      reason: null,
    };
    const entries: ProjectWorkingDirectoryEntries = {
      workingDirectory: 'D:\\work\\demo',
      available: true,
      reason: null,
      truncated: true,
      entries: [
        { name: 'docs', type: 'directory', size: null },
        { name: 'readme.md', type: 'file', size: 2048 },
        { name: 'shortcut', type: 'symlink', size: null },
      ],
    };
    apiGet.mockImplementation((url: string) =>
      url.endsWith('/entries') ? Promise.resolve(entries) : Promise.resolve(status),
    );
    const user = userEvent.setup();
    renderWithProviders(
      <ProjectOverviewDialog
        open
        project={{ ...PROJECT, workingDirectory: 'D:\\work\\demo' }}
        conversations={CONVERSATIONS}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={vi.fn()}
      />,
    );

    const preview = await screen.findByTestId('project-overview-working-dir-preview');
    expect(apiGet).not.toHaveBeenCalledWith('/api/projects/p1/working-directory/entries');

    await user.click(preview);
    expect(await screen.findByTestId('project-overview-working-dir-entry-readme.md')).toHaveTextContent(
      '文件 · 2.0 KB',
    );
    expect(screen.getByTestId('project-overview-working-dir-entry-docs')).toHaveTextContent(
      '文件夹 · —',
    );
    expect(screen.getByTestId('project-overview-working-dir-entry-shortcut')).toHaveTextContent(
      '符号链接 · —',
    );
    expect(screen.getByTestId('project-overview-working-dir-entries-truncated')).toHaveTextContent(
      '仅显示前 3 项',
    );
    expect(apiGet).toHaveBeenCalledWith('/api/projects/p1/working-directory/entries');
    expect(apiPost).not.toHaveBeenCalled();
    expect(apiPatch).not.toHaveBeenCalled();
    expect(apiDelete).not.toHaveBeenCalled();
  });
});
