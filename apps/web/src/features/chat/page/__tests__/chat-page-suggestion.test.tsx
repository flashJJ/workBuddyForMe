// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { Assistant, Conversation, KnowledgeBase, ProjectSuggestion, ProjectSummary } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ASSISTANT, MODEL, PROVIDER } from '../test-fixtures';
import { COMPACTED_CONVERSATION } from './chat-page-fixtures';
import { ChatPage } from '../chat-page';

const A2: Assistant = { ...ASSISTANT, id: 'a2', name: '写作助手', emoji: '✍️' };

const P1: ProjectSummary = {
  id: 'p1',
  name: '论文',
  emoji: '📚',
  color: null,
  description: '',
  instructions: '',
  defaultAssistantId: null,
  knowledgeBaseIds: [],
  workingDirectory: null,
  pinned: false,
  archivedAt: null,
  conversationCount: 1,
  lastMessageAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

const KB = { id: 'kb1', name: '产品库' } as unknown as KnowledgeBase;

const C2: Conversation = {
  ...COMPACTED_CONVERSATION,
  id: 'c2',
  title: '散会话',
  projectId: null,
  assistantId: 'a1',
};

const mocks = vi.hoisted(() => ({
  streamSend: vi.fn(async (_input: unknown, _handlers: unknown) => undefined),
  state: {
    list: [] as Conversation[],
    projects: [] as ProjectSummary[],
    suggestion: null as ProjectSuggestion | null,
    getPaths: [] as string[],
    patchCalls: [] as Array<{ path: string; body: Record<string, unknown> }>,
    postCalls: [] as Array<{ path: string; body: Record<string, unknown> }>,
  },
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiGet: vi.fn(async (path: string) => {
      mocks.state.getPaths.push(path);
      if (path === '/api/assistants') return [ASSISTANT, A2];
      if (path === '/api/settings') {
        return { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' };
      }
      if (path === '/api/providers') return [PROVIDER];
      if (path === '/api/providers/p1/models') return [MODEL];
      if (path.startsWith('/api/projects')) return mocks.state.projects;
      if (path.startsWith('/api/knowledge-bases')) return [KB];
      if (path.startsWith('/api/conversations?')) return mocks.state.list;
      if (path.startsWith('/api/conversations/')) {
        const id = path.split('/').pop()!;
        return mocks.state.list.find((item) => item.id === id) ?? null;
      }
      return [];
    }),
    apiPatch: vi.fn(async (path: string, body?: Record<string, unknown>) => {
      mocks.state.patchCalls.push({ path, body: body ?? {} });
      const id = path.split('/').pop()!;
      const current = mocks.state.list.find((item) => item.id === id) ?? null;
      if (!current) return {};
      const updated = { ...current, ...(body ?? {}) } as Conversation;
      mocks.state.list = mocks.state.list.map((item) => (item.id === id ? updated : item));
      return updated;
    }),
    apiPost: vi.fn(async (path: string, body?: Record<string, unknown>) => {
      mocks.state.postCalls.push({ path, body: body ?? {} });
      if (path.endsWith('/suggest-project')) return { suggestion: mocks.state.suggestion };
      if (path === '/api/projects') {
        return { ...P1, id: 'p-new', name: String(body?.name ?? '新项目'), emoji: body?.emoji ?? null };
      }
      return {};
    }),
    apiPut: vi.fn(async () => ({})),
    apiDelete: vi.fn(async () => ({})),
    apiSend: vi.fn(async () => ({})),
    apiUpload: vi.fn(async () => ({})),
  };
});

vi.mock('@/lib/hooks/chat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/hooks/chat')>();
  return {
    ...actual,
    useChatStream: () => ({ send: mocks.streamSend, stop: vi.fn(), streaming: false }),
  };
});

function setup(suggestion: ProjectSuggestion) {
  mocks.state.list = [{ ...C2, projectId: null }];
  mocks.state.projects = [P1];
  mocks.state.suggestion = suggestion;
  mocks.state.getPaths = [];
  mocks.state.patchCalls = [];
  mocks.state.postCalls = [];
}

async function openSuggestionDialog() {
  renderWithProviders(<ChatPage />);
  expect(await screen.findByText('散会话')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('conversation-row-more-c2'));
  fireEvent.click(screen.getByTestId('conversation-row-suggest-project-c2'));
  return screen.findByTestId('suggest-project-dialog');
}

describe('v7.43 对话页 · AI 建议归类接线', () => {
  beforeEach(() => setup({ decision: 'none', confidence: 0, reason: '' }));
  afterEach(() => vi.clearAllMocks());

  it('existing 建议：点击采纳后提交 PATCH projectId，不创建项目', async () => {
    setup({
      decision: 'existing',
      projectId: 'p1',
      projectName: '论文',
      confidence: 0.85,
      reason: '主题一致',
    });
    await openSuggestionDialog();
    expect(await screen.findByTestId('suggest-project-name')).toHaveTextContent('论文');
    expect(mocks.state.patchCalls).toEqual([]);

    fireEvent.click(screen.getByTestId('suggest-project-adopt-existing'));
    await waitFor(() =>
      expect(mocks.state.patchCalls).toEqual([
        { path: '/api/conversations/c2', body: { projectId: 'p1' } },
      ]),
    );
    expect(mocks.state.postCalls.filter((call) => call.path === '/api/projects')).toEqual([]);
  });

  it('new 建议：点击「新建并归入」顺序创建项目并移动会话', async () => {
    setup({
      decision: 'new',
      draft: { name: '播客项目', emoji: '🎙️', description: '播客策划' },
      confidence: 0.7,
      reason: '新主题',
    });
    await openSuggestionDialog();
    await screen.findByTestId('suggest-project-new-note');

    fireEvent.click(screen.getByTestId('suggest-project-create-and-move'));
    await waitFor(() =>
      expect(mocks.state.patchCalls).toEqual([
        { path: '/api/conversations/c2', body: { projectId: 'p-new' } },
      ]),
    );
    const createCall = mocks.state.postCalls.find((call) => call.path === '/api/projects');
    expect(createCall?.body).toMatchObject({
      name: '播客项目',
      emoji: '🎙️',
      description: '播客策划',
      workingDirectory: null,
    });
  });
});
