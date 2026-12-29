// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { ASSISTANT, MODEL, PROVIDER } from './test-fixtures';
import { ChatPage } from './chat-page';
import {
  COMPACTED_CONVERSATION,
  SOURCE_MESSAGE,
  encoder,
} from './__tests__/chat-page-fixtures';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('对话页（TR-27.1）', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
  afterEach(() => vi.unstubAllGlobals());

  it('未配置对话模型时展示配置向导引导', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      const data =
        url === '/api/assistants'
          ? [ASSISTANT]
          : url === '/api/settings'
            ? { defaultChatModelId: null, defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' }
            : [];
      return new Response(JSON.stringify({ success: true, data }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    renderWithProviders(<ChatPage />);

    expect(await screen.findByRole('button', { name: '打开配置向导' })).toBeInTheDocument();
  });

  it('v7.70：设置/模型加载期间显示加载态，不闪现无可用对话模型空态', async () => {
    let resolveSettings!: (response: Response) => void;
    const pendingSettings = new Promise<Response>((resolve) => {
      resolveSettings = resolve;
    });
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === '/api/settings') return pendingSettings;
      const data = url === '/api/assistants' ? [ASSISTANT] : [];
      return new Response(JSON.stringify({ success: true, data }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    renderWithProviders(<ChatPage />);

    expect(await screen.findByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开配置向导' })).not.toBeInTheDocument();

    resolveSettings(
      new Response(
        JSON.stringify({
          success: true,
          data: { defaultChatModelId: null, defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
    expect(await screen.findByRole('button', { name: '打开配置向导' })).toBeInTheDocument();
  });

  it('v6.0：无对话模型但有历史消息时，消息区只读可回看并给出配置条', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      let data: unknown = [];
      if (url === '/api/assistants') data = [ASSISTANT];
      else if (url === '/api/settings')
        data = { defaultChatModelId: null, defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' };
      else if (url === '/api/conversations/c1') data = COMPACTED_CONVERSATION;
      else if (url === '/api/conversations/c1/messages') data = [SOURCE_MESSAGE];
      else if (url.startsWith('/api/conversations?')) data = [COMPACTED_CONVERSATION];
      return new Response(JSON.stringify({ success: true, data }), {
        headers: { 'content-type': 'application/json' },
      });
    });

    renderWithProviders(
      <ChatPage deepLinkConversationId="c1" deepLinkMessageId="m9" />,
    );

    // 历史消息与高亮保留，不再被整块配置引导替换
    expect(await screen.findByText('这条回答来自记忆溯源深链')).toBeInTheDocument();
    expect(screen.getByTestId('message-m9')).toHaveAttribute('data-highlighted', 'true');
    expect(screen.getByTestId('chat-setup-banner')).toBeInTheDocument();
    expect(screen.queryByText('还没有可用的对话模型')).not.toBeInTheDocument();
    // 只读：没有输入框，也没有可点的重试
    expect(screen.queryByLabelText('消息输入框')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新生成' })).not.toBeInTheDocument();
  });

  it('端到端：发送消息后渲染用户气泡与流式回复，并自动归入新会话', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === '/api/chat/stream') {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const frames = [
              'event: meta\ndata: {"messageId":"m9","conversationId":"c9"}\n\n',
              'event: delta\ndata: {"content":"你好呀"}\n\n',
              'event: done\ndata: {"content":"你好呀","usage":null}\n\n',
            ];
            for (const frame of frames) controller.enqueue(encoder.encode(frame));
            controller.close();
          },
        });
        return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
      }
      const data =
        url === '/api/assistants'
          ? [ASSISTANT]
          : url === '/api/settings'
            ? { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' }
            : url === '/api/providers'
              ? [PROVIDER]
              : url === '/api/providers/p1/models'
                ? [MODEL]
                : [];
      return new Response(JSON.stringify({ success: true, data }), {
        headers: { 'content-type': 'application/json' },
      });
    });

    const user = userEvent.setup();
    renderWithProviders(<ChatPage />);

    const input = await screen.findByLabelText('消息输入框');
    await user.type(input, '在吗');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(screen.getByText('你好呀')).toBeInTheDocument());
    expect(screen.getByText('在吗')).toBeInTheDocument();
    const streamCall = vi.mocked(fetch).mock.calls.find((call) => String(call[0]) === '/api/chat/stream');
    expect(streamCall).toBeDefined();
  });

  it('v0.5：会话已压缩时头部显示徽标，点击弹窗展示摘要正文', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === '/api/chat/stream') {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const frames = [
              'event: meta\ndata: {"messageId":"m10","conversationId":"c1"}\n\n',
              'event: delta\ndata: {"content":"好的"}\n\n',
              'event: done\ndata: {"content":"好的","usage":null}\n\n',
            ];
            for (const frame of frames) controller.enqueue(encoder.encode(frame));
            controller.close();
          },
        });
        return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
      }
      let data: unknown = [];
      if (url === '/api/assistants') data = [ASSISTANT];
      else if (url === '/api/settings')
        data = { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' };
      else if (url === '/api/providers') data = [PROVIDER];
      else if (url === '/api/providers/p1/models') data = [MODEL];
      else if (url.startsWith('/api/conversations?')) data = [COMPACTED_CONVERSATION];
      return new Response(JSON.stringify({ success: true, data }), {
        headers: { 'content-type': 'application/json' },
      });
    });

    const user = userEvent.setup();
    renderWithProviders(<ChatPage />);

    const input = await screen.findByLabelText('消息输入框');
    await user.type(input, '继续');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    const badge = await screen.findByTestId('compaction-badge');
    expect(badge).toHaveTextContent('已压缩 6 条早期消息');
    await user.click(badge);
    expect(await screen.findByTestId('conversation-summary-text')).toHaveTextContent(
      '用户偏好中文回复；正在筹备周末露营。',
    );
  });

  it('v2.6 深链：解析来源会话并高亮来源消息', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      let data: unknown = [];
      if (url === '/api/assistants') data = [ASSISTANT];
      else if (url === '/api/settings')
        data = { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' };
      else if (url === '/api/providers') data = [PROVIDER];
      else if (url === '/api/providers/p1/models') data = [MODEL];
      else if (url === '/api/conversations/c1') data = COMPACTED_CONVERSATION;
      else if (url === '/api/conversations/c1/messages') data = [SOURCE_MESSAGE];
      else if (url.startsWith('/api/conversations?')) data = [COMPACTED_CONVERSATION];
      return new Response(JSON.stringify({ success: true, data }), {
        headers: { 'content-type': 'application/json' },
      });
    });

    renderWithProviders(
      <ChatPage deepLinkConversationId="c1" deepLinkMessageId="m9" />,
    );

    expect(await screen.findByText('这条回答来自记忆溯源深链')).toBeInTheDocument();
    expect(screen.getByTestId('message-m9')).toHaveAttribute('data-highlighted', 'true');
  });

  it('v2.6 深链：来源会话已删除时给出可读提示', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === '/api/conversations/gone') {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: 'NOT_FOUND', message: '会话不存在' },
          }),
          { status: 404, headers: { 'content-type': 'application/json' } },
        );
      }
      const data =
        url === '/api/assistants'
          ? [ASSISTANT]
          : url === '/api/settings'
            ? { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' }
            : url === '/api/providers'
              ? [PROVIDER]
              : url === '/api/providers/p1/models'
                ? [MODEL]
                : [];
      return new Response(JSON.stringify({ success: true, data }), {
        headers: { 'content-type': 'application/json' },
      });
    });

    renderWithProviders(<ChatPage deepLinkConversationId="gone" />);

    expect(await screen.findByText('来源会话已删除')).toBeInTheDocument();
  });

  it('v2.6 深链：来源消息已删除时提示且不误高亮', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      let data: unknown = [];
      if (url === '/api/assistants') data = [ASSISTANT];
      else if (url === '/api/settings')
        data = { defaultChatModelId: 'm1', defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN' };
      else if (url === '/api/providers') data = [PROVIDER];
      else if (url === '/api/providers/p1/models') data = [MODEL];
      else if (url === '/api/conversations/c1') data = COMPACTED_CONVERSATION;
      else if (url === '/api/conversations/c1/messages') data = [SOURCE_MESSAGE];
      else if (url.startsWith('/api/conversations?')) data = [COMPACTED_CONVERSATION];
      return new Response(JSON.stringify({ success: true, data }), {
        headers: { 'content-type': 'application/json' },
      });
    });

    renderWithProviders(
      <ChatPage deepLinkConversationId="c1" deepLinkMessageId="missing" />,
    );

    expect(await screen.findByText('来源消息已删除')).toBeInTheDocument();
    expect(screen.getByTestId('message-m9')).not.toHaveAttribute('data-highlighted');
  });
});
