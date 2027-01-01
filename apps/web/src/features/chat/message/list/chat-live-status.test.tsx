// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import type { Message } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { MessageList } from '../message-list';
import { ChatLiveStatus } from './chat-live-status';

function makeMessage(partial: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    conversationId: 'c1',
    role: 'assistant',
    content: '你好',
    contentParts: [],
    status: 'completed',
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    citations: [],
    toolTrace: [],
    feedback: null,
    feedbackAt: null,
    errorCode: null,
    errorMessage: null,
    createdAt: '2025-01-01T00:00:00.000Z',
    ...partial,
  };
}

describe('UX-05 ChatLiveStatus（读屏流式状态播报）', () => {
  it('历史首屏不播报；发送 → 首字 → 完成逐段播报且占位不重复', () => {
    const history = makeMessage({ id: 'old', status: 'completed', content: '历史回复' });
    const { rerender } = renderWithProviders(
      <ChatLiveStatus messages={[history]} streaming={false} conversationId="c1" />,
    );
    const status = screen.getByTestId('chat-live-status');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status.textContent).toBe('');

    const user = makeMessage({ id: 'u1', role: 'user', content: '你好' });
    rerender(<ChatLiveStatus messages={[history, user]} streaming conversationId="c1" />);
    expect(status.textContent).toBe('消息已发送，等待回复');

    const placeholder = makeMessage({ id: 'a1', status: 'streaming', content: '' });
    rerender(
      <ChatLiveStatus messages={[history, user, placeholder]} streaming conversationId="c1" />,
    );
    expect(status.textContent).toBe('消息已发送，等待回复');

    const streaming = makeMessage({ id: 'a1', status: 'streaming', content: '你' });
    rerender(
      <ChatLiveStatus messages={[history, user, streaming]} streaming conversationId="c1" />,
    );
    expect(status.textContent).toBe('助手开始回复');

    const done = makeMessage({ id: 'a1', status: 'completed', content: '你好呀' });
    rerender(
      <ChatLiveStatus messages={[history, user, done]} streaming={false} conversationId="c1" />,
    );
    expect(status.textContent).toBe('回复已生成完成');
  });

  it('失败与停止分别播报', () => {
    const history = makeMessage({ id: 'old', status: 'completed', content: '历史' });
    const { rerender } = renderWithProviders(
      <ChatLiveStatus messages={[history]} streaming={false} conversationId="c1" />,
    );
    const status = screen.getByTestId('chat-live-status');
    const failed = makeMessage({
      id: 'a-err',
      status: 'error',
      content: '',
      errorCode: 'PROVIDER_ERROR',
      errorMessage: '失败',
    });
    rerender(<ChatLiveStatus messages={[history, failed]} streaming={false} conversationId="c1" />);
    expect(status.textContent).toBe('回复生成失败');
    const stopped = makeMessage({ id: 'a-stop', status: 'stopped', content: '部分' });
    rerender(
      <ChatLiveStatus messages={[history, stopped]} streaming={false} conversationId="c1" />,
    );
    expect(status.textContent).toBe('回复已停止');
  });

  it('切换会话以当前状态为基线，不重播历史', () => {
    const m1 = makeMessage({ id: 'a1', status: 'completed', content: '会话一' });
    const { rerender } = renderWithProviders(
      <ChatLiveStatus messages={[m1]} streaming={false} conversationId="c1" />,
    );
    const status = screen.getByTestId('chat-live-status');
    const m2 = makeMessage({ id: 'a2', status: 'completed', content: '会话二' });
    rerender(<ChatLiveStatus messages={[m2]} streaming={false} conversationId="c2" />);
    expect(status.textContent).toBe('');
    const streaming = makeMessage({ id: 'a2', status: 'streaming', content: '生成' });
    rerender(<ChatLiveStatus messages={[streaming]} streaming conversationId="c2" />);
    expect(status.textContent).toBe('助手开始回复');
  });

  it('消息列表：role=log / aria-live / aria-relevant 与隐藏状态区接入', () => {
    const history = makeMessage({ id: 'm-old', status: 'completed', content: '历史回复' });
    renderWithProviders(
      <MessageList messages={[history]} assistantName="通用助手" streaming={false} />,
    );
    const list = screen.getByTestId('message-list');
    expect(list).toHaveAttribute('role', 'log');
    expect(list).toHaveAttribute('aria-live', 'polite');
    expect(list).toHaveAttribute('aria-relevant', 'additions');
    expect(list).toHaveAttribute('aria-label', '对话消息');
    expect(screen.getByTestId('chat-live-status')).toBeInTheDocument();
  });
});
