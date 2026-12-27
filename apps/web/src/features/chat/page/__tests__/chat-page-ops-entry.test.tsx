// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { Conversation } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ASSISTANT, MODEL, PROVIDER } from '../test-fixtures';
import { ChatPage } from '../chat-page';

const OPS_CONVERSATION: Conversation = {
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
};

const mocks = vi.hoisted(() => ({
  streamSend: vi.fn(async (_input: unknown, _handlers: unknown) => undefined),
  state: {
    workList: [] as Conversation[],
    opsList: [] as Conversation[],
    detail: {} as Record<string, Conversation>,
    postCalls: [] as Array<{ path: string; body?: unknown }>,
  },
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiGet: vi.fn(async (path: string) => {
      if (path === '/api/assistants') return [ASSISTANT];
      if (path === '/api/settings') {
        return { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' };
      }
      if (path === '/api/providers') return [PROVIDER];
      if (path === '/api/providers/p1/models') return [MODEL];
      if (path.startsWith('/api/events/usage')) return { assistantId: 'a1', dateKey: '', items: [] };
      if (path.startsWith('/api/projects')) return [];
      if (path.startsWith('/api/knowledge-bases')) return [];
      if (path.startsWith('/api/conversations?')) {
        return path.includes('kind=ops') ? mocks.state.opsList : mocks.state.workList;
      }
      if (path.startsWith('/api/conversations/')) {
        const id = path.split('/').pop()!;
        return (
          mocks.state.detail[id] ??
          mocks.state.workList.find((item) => item.id === id) ??
          mocks.state.opsList.find((item) => item.id === id) ??
          null
        );
      }
      return [];
    }),
    apiPost: vi.fn(async (path: string, body?: unknown) => {
      mocks.state.postCalls.push({ path, body });
      if (path === '/api/conversations') {
        mocks.state.detail[OPS_CONVERSATION.id] = OPS_CONVERSATION;
        return OPS_CONVERSATION;
      }
      return {};
    }),
    apiPut: vi.fn(async () => ({})),
    apiPatch: vi.fn(async () => ({})),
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

async function clickOpsEntry() {
  const entry = await screen.findByTestId('ops-mode-open');
  await waitFor(() => expect(entry).not.toBeDisabled());
  fireEvent.click(entry);
}

describe('v7.59 对话页 · 桌宠指挥模式入口与引导', () => {
  beforeEach(() => {
    mocks.state.workList = [];
    mocks.state.opsList = [];
    mocks.state.detail = {};
    mocks.state.postCalls = [];
  });
  afterEach(() => vi.clearAllMocks());

  it('点击入口创建 kind=ops 会话并展示配置代办标识、专属空态与示例引导', async () => {
    renderWithProviders(<ChatPage />);
    await clickOpsEntry();

    await waitFor(() => expect(mocks.state.postCalls).toHaveLength(1));
    expect(mocks.state.postCalls[0]).toEqual({
      path: '/api/conversations',
      body: { assistantId: 'a1', kind: 'ops' },
    });
    expect(await screen.findByTestId('ops-chat-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('chat-ops-mode-summary')).toHaveTextContent(
      '指挥模式 · 配置代办（写入先预览确认',
    );
    expect(screen.getByTestId('ops-mode-write-note')).toHaveTextContent('写入前会先给出预览与一次性确认');
    expect(screen.queryByTestId('chat-empty-templates')).toBeNull();

    fireEvent.click(screen.getByText('列出我的项目和助手'));
    await waitFor(() => expect(screen.getByLabelText('消息输入框')).toHaveValue('列出我的项目和助手'));
  });

  it('已有 ops 会话时复用最近一条，不重复创建', async () => {
    mocks.state.opsList = [OPS_CONVERSATION];
    mocks.state.detail[OPS_CONVERSATION.id] = OPS_CONVERSATION;
    renderWithProviders(<ChatPage />);
    await clickOpsEntry();

    expect(await screen.findByTestId('ops-chat-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('chat-ops-mode-summary')).toBeInTheDocument();
    expect(mocks.state.postCalls).toHaveLength(0);
  });
});
