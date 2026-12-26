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
  description: '',
  instructions: '',
  defaultAssistantId: null,
  knowledgeBaseIds: [],
  workingDirectory: null,
  pinned: false,
  archivedAt: null,
  conversationCount: 0,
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
      if (path === '/api/assistants') return [ASSISTANT as Assistant];
      if (path === '/api/settings') {
        return { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' };
      }
      if (path === '/api/providers') return [PROVIDER];
      if (path === '/api/providers/p1/models') return [MODEL];
      if (path.startsWith('/api/projects')) return [P1];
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
      if (path === '/api/conversations/suggest-project-batch') {
        return {
          items: [
            {
              conversationId: 'c2',
              title: '散会话',
              suggestion: {
                decision: 'existing',
                projectId: 'p1',
                projectName: '论文',
                confidence: 0.85,
                reason: '主题一致',
              },
            },
          ],
        };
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
  return { ...actual, useChatStream: () => ({ send: mocks.streamSend, stop: vi.fn(), streaming: false }) };
});

describe('v7.47 对话页 · 批量项目建议接线', () => {
  beforeEach(() => {
    mocks.state.list = [{ ...C2, projectId: null }];
    mocks.state.getPaths = [];
    mocks.state.patchCalls = [];
    mocks.state.postCalls = [];
  });
  afterEach(() => vi.clearAllMocks());

  it('未分组入口打开批量弹窗，逐条采纳后仅移动该会话', async () => {
    renderWithProviders(<ChatPage />);
    expect(await screen.findByText('散会话')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ungrouped-suggest-batch'));
    expect(await screen.findByTestId('batch-suggest-project-dialog')).toBeInTheDocument();
    expect(await screen.findByTestId('batch-suggest-item-c2')).toHaveTextContent('论文');
    expect(mocks.state.postCalls).toEqual([
      { path: '/api/conversations/suggest-project-batch', body: {} },
    ]);
    expect(mocks.state.patchCalls).toEqual([]);

    fireEvent.click(screen.getByTestId('batch-suggest-adopt-c2'));
    await waitFor(() =>
      expect(mocks.state.patchCalls).toEqual([
        { path: '/api/conversations/c2', body: { projectId: 'p1' } },
      ]),
    );
  });
});
