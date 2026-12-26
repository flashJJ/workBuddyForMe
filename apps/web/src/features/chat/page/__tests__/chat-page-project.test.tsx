// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Assistant, Conversation, KnowledgeBase, ProjectSummary } from '@wbfm/shared/types';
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
  instructions: '只用项目资料',
  defaultAssistantId: 'a2',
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
  title: '项目会话',
  projectId: 'p1',
  assistantId: 'a1',
};

const mocks = vi.hoisted(() => ({
  streamSend: vi.fn(async (_input: unknown, _handlers: unknown) => undefined),
  state: {
    list: [] as Conversation[],
    projects: [] as ProjectSummary[],
    detail: {} as Record<string, Conversation>,
    getPaths: [] as string[],
    patchCalls: [] as Array<{ path: string; body: Record<string, unknown> }>,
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
        return {
          defaultChatModelId: 'm1',
          defaultEmbeddingModelId: null,
          theme: 'light',
          language: 'zh-CN',
        };
      }
      if (path === '/api/providers') return [PROVIDER];
      if (path === '/api/providers/p1/models') return [MODEL];
      if (path.startsWith('/api/projects')) return mocks.state.projects;
      if (path.startsWith('/api/knowledge-bases')) return [KB];
      if (path.startsWith('/api/conversations?')) return mocks.state.list;
      if (path.startsWith('/api/conversations/')) {
        const id = path.split('/').pop()!;
        return mocks.state.detail[id] ?? mocks.state.list.find((item) => item.id === id) ?? null;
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
    apiPost: vi.fn(async () => ({})),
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

function setup(options: { conversations?: Conversation[]; detail?: Record<string, Conversation> } = {}) {
  mocks.state.list = options.conversations ?? [];
  mocks.state.projects = [P1];
  mocks.state.detail = options.detail ?? {};
  mocks.state.getPaths = [];
  mocks.state.patchCalls = [];
  mocks.streamSend.mockClear();
}

describe('对话页 · v7.40 项目工作区', () => {
  beforeEach(() => setup());
  afterEach(() => vi.clearAllMocks());

  it('会话列按项目分组展示且不再按助手过滤', async () => {
    setup({ conversations: [C1] });
    renderWithProviders(<ChatPage />);

    expect(await screen.findByText('项目会话')).toBeInTheDocument();
    expect(screen.getByTestId('project-section-p1')).toBeInTheDocument();
    const listCall = mocks.state.getPaths.find((path) => path.startsWith('/api/conversations?'));
    expect(listCall).toContain('kind=work');
    expect(listCall).not.toContain('assistantId=');
  });

  it('项目下新建对话：继承默认助手并展示上下文条，新会话请求携带 projectId', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ChatPage />);

    await user.click(await screen.findByTestId('project-new-p1'));
    expect(screen.getByTestId('chat-project-open')).toHaveTextContent('📚 论文');
    expect(screen.getByTestId('project-context-kb')).toHaveTextContent('知识库：产品库');
    expect(screen.getByTestId('project-context-assistant')).toHaveTextContent('默认助手：写作助手');
    expect(screen.getByTestId('project-context-instructions')).toHaveTextContent('项目约定已设');
    expect(screen.getByTestId('assistant-switcher')).toHaveTextContent('写作助手');

    const input = await screen.findByLabelText('消息输入框');
    await user.type(input, '帮我查资料');
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.streamSend).toHaveBeenCalled());
    expect(mocks.streamSend.mock.calls[0]![0]).toMatchObject({
      assistantId: 'a2',
      projectId: 'p1',
      content: '帮我查资料',
    });
  });

  it('切换助手不重置项目、不改写旧会话；新会话沿用当前项目', async () => {
    setup({ conversations: [C1] });
    const user = userEvent.setup();
    renderWithProviders(<ChatPage />);

    fireEvent.click(await screen.findByText('项目会话'));
    expect(screen.getByTestId('chat-project-open')).toHaveTextContent('📚 论文');

    fireEvent.keyDown(screen.getByTestId('assistant-switcher'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: /写作助手/ }));

    expect(screen.getByTestId('chat-project-open')).toHaveTextContent('📚 论文');
    expect(mocks.state.patchCalls).toHaveLength(0);

    const input = await screen.findByLabelText('消息输入框');
    await user.type(input, '继续');
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.streamSend).toHaveBeenCalled());
    expect(mocks.streamSend.mock.calls[0]![0]).toMatchObject({
      assistantId: 'a2',
      projectId: 'p1',
    });
  });

  it('头部可把未分组会话移动到项目并提交 PATCH projectId', async () => {
    const c2: Conversation = { ...C1, id: 'c2', title: '未分组会话', projectId: null };
    setup({ conversations: [c2] });
    const user = userEvent.setup();
    renderWithProviders(<ChatPage />);

    fireEvent.click(await screen.findByText('未分组会话'));
    expect(screen.getByTestId('chat-project-ungrouped')).toHaveTextContent('未分组');
    fireEvent.click(screen.getByTestId('chat-project-move'));

    expect(await screen.findByTestId('move-to-project-dialog')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('move-target-select'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: /论文/ }));
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => {
      expect(mocks.state.patchCalls).toEqual([
        { path: '/api/conversations/c2', body: { projectId: 'p1' } },
      ]);
    });
  });

  it('v7.41：拖拽会话到项目提交 PATCH；Alt+2 切最近视图、Alt+↓ 选择会话', async () => {
    const c2: Conversation = { ...C1, id: 'c2', title: '散会话', projectId: null };
    setup({ conversations: [C1, c2] });
    renderWithProviders(<ChatPage />);
    expect(await screen.findByText('散会话')).toBeInTheDocument();

    const store: Record<string, string> = {};
    const dataTransfer = {
      setData: (key: string, value: string) => {
        store[key] = value;
      },
      getData: (key: string) => store[key] ?? '',
      effectAllowed: '',
    };
    fireEvent.dragStart(screen.getByTestId('conversation-row-c2'), { dataTransfer });
    fireEvent.dragOver(screen.getByTestId('project-section-p1'), { dataTransfer });
    fireEvent.drop(screen.getByTestId('project-section-p1'), { dataTransfer });
    await waitFor(() =>
      expect(mocks.state.patchCalls).toContainEqual({
        path: '/api/conversations/c2',
        body: { projectId: 'p1' },
      }),
    );

    fireEvent.keyDown(window, { key: '2', altKey: true });
    await waitFor(() => expect(screen.getByTestId('sidebar-recent')).toBeInTheDocument());
    expect(screen.getByTestId('sidebar-view-recent')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.keyDown(window, { key: 'ArrowDown', altKey: true });
    await waitFor(() => expect(screen.getByTestId('chat-project-open')).toHaveTextContent('📚 论文'));
  });
});
