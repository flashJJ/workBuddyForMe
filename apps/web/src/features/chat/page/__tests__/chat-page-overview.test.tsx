// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { Assistant, Conversation, KnowledgeBase, ProjectSummary } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ASSISTANT, MODEL, PROVIDER } from '../test-fixtures';
import { COMPACTED_CONVERSATION } from './chat-page-fixtures';
import { ChatPage } from '../chat-page';

const P1: ProjectSummary = {
  id: 'p1',
  name: '论文',
  emoji: '📚',
  color: null,
  description: '毕业设计',
  instructions: '先查资料',
  defaultAssistantId: null,
  knowledgeBaseIds: ['kb1'],
  workingDirectory: null,
  pinned: false,
  archivedAt: null,
  conversationCount: 1,
  lastMessageAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};
const KB = { id: 'kb1', name: '产品库' } as unknown as KnowledgeBase;
const C1: Conversation = {
  ...COMPACTED_CONVERSATION,
  id: 'c1',
  title: '论文会话',
  projectId: 'p1',
  assistantId: 'a1',
};
const mocks = vi.hoisted(() => ({
  streamSend: vi.fn(async (_input: unknown, _handlers: unknown) => undefined),
  state: { list: [] as Conversation[], projects: [] as ProjectSummary[], getPaths: [] as string[] },
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiGet: vi.fn(async (path: string) => {
      mocks.state.getPaths.push(path);
      if (path === '/api/assistants') return [ASSISTANT as Assistant];
      if (path === '/api/settings') return { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' };
      if (path === '/api/providers') return [PROVIDER];
      if (path === '/api/providers/p1/models') return [MODEL];
      if (path.startsWith('/api/projects')) return mocks.state.projects;
      if (path.startsWith('/api/knowledge-bases')) return [KB];
      if (path.startsWith('/api/conversations?')) return mocks.state.list;
      if (path.startsWith('/api/conversations/')) return mocks.state.list.find((c) => c.id === path.split('/').pop()) ?? null;
      return [];
    }),
    apiPost: vi.fn(async () => ({})),
    apiPut: vi.fn(async () => ({})),
    apiPatch: vi.fn(async () => ({})),
    apiDelete: vi.fn(async () => ({})),
    apiSend: vi.fn(async () => ({})),
    apiUpload: vi.fn(async () => ({})),
  };
});

vi.mock('@/lib/hooks/chat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/hooks/chat')>();
  return { ...actual, useChatStream: () => ({ send: mocks.streamSend, stop: vi.fn(), streaming: false }) };
});

describe('v7.45 对话页 · 项目概览接线', () => {
  beforeEach(() => {
    mocks.state.list = [C1];
    mocks.state.projects = [P1];
    mocks.state.getPaths = [];
  });
  afterEach(() => vi.clearAllMocks());

  it('项目菜单打开概览，编辑入口切到项目弹窗', async () => {
    renderWithProviders(<ChatPage />);
    expect(await screen.findByText('论文会话')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('project-more-p1'));
    fireEvent.click(screen.getByTestId('project-overview-p1'));

    expect(await screen.findByTestId('project-overview-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('project-overview-instructions')).toHaveTextContent('先查资料');
    expect(screen.getByTestId('project-overview-conversation-c1')).toHaveTextContent('论文会话');
    fireEvent.click(screen.getByTestId('project-overview-edit'));
    await waitFor(() => expect(screen.getByTestId('project-dialog')).toBeInTheDocument());
    expect(screen.queryByTestId('project-overview-dialog')).toBeNull();
  });
});
