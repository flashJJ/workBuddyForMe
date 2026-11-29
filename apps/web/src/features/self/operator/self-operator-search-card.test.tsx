// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { SelfOperatorSearchCard } from './self-operator-search-card';

const { push, mutate, state } = vi.hoisted(() => ({
  push: vi.fn(),
  mutate: vi.fn(),
  state: { snippets: [] as unknown[], disabled: false },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));

vi.mock('../use-self', () => ({
  useSelfOperatorSearch: () => ({
    mutate,
    isPending: false,
    isError: false,
    isSuccess: true,
    data: { snippets: state.snippets, disabled: state.disabled },
  }),
}));

describe('v5.19–v5.21 她想起的片段：回到那段话', () => {
  beforeEach(() => {
    push.mockClear();
    mutate.mockClear();
    state.snippets = [];
    state.disabled = false;
  });

  it('检索后点击片段跳到命中的那段话', async () => {
    state.snippets = [
      {
        assistantName: '小助手',
        conversationId: 'conv-1',
        messageId: 'msg-1',
        title: '登录问题',
        at: '2026-11-29T08:00:00.000Z',
        content: '…登录报错是因为 token 过期…',
      },
    ];
    const user = userEvent.setup();
    renderWithProviders(<SelfOperatorSearchCard />);

    await user.type(screen.getByTestId('self-operator-search-input'), '登录报错');
    await user.click(screen.getByTestId('self-operator-search-submit'));
    expect(mutate).toHaveBeenCalledWith('登录报错');
    expect(screen.getByText(/token 过期/)).toBeInTheDocument();

    await user.click(screen.getByTestId('self-operator-snippet-open'));
    expect(push).toHaveBeenCalledWith('/chat?conversation=conv-1&message=msg-1');
  });

  it('无片段时不渲染跳转按钮', () => {
    renderWithProviders(<SelfOperatorSearchCard />);

    expect(screen.getByText('这次没翻到相关片段。')).toBeInTheDocument();
    expect(screen.queryByTestId('self-operator-snippet-open')).toBeNull();
  });

  it('自我记忆关闭时显示独立提示，不误报「没翻到」', () => {
    state.disabled = true;
    renderWithProviders(<SelfOperatorSearchCard />);

    expect(screen.getByText('「自我记忆」已关闭，她暂时翻不了旧对话。')).toBeInTheDocument();
    expect(screen.queryByText('这次没翻到相关片段。')).toBeNull();
  });

  it('少于 3 个字时提示并禁用提交，不发起检索', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SelfOperatorSearchCard />);

    await user.type(screen.getByTestId('self-operator-search-input'), '登录');
    expect(screen.getByText('至少输入 3 个字才能翻找。')).toBeInTheDocument();
    expect(screen.getByTestId('self-operator-search-submit')).toBeDisabled();
    expect(mutate).not.toHaveBeenCalled();
  });
});
