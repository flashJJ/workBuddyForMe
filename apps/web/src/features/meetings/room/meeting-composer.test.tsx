// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MeetingComposer } from './meeting-composer';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

describe('MeetingComposer 点名辅助', () => {
  it('点击成员插入 @名字，不自动发送；无有效点名时明确提示只保存', () => {
    const change = vi.fn();
    const submit = vi.fn();
    const { rerender } = render(<MeetingComposer
      mode="manual" members={[{ id: 'a', name: '阿策' }]} draft="请说"
      onDraftChange={change} busy={false} onSubmit={submit}
    />);
    expect(screen.getByTestId('meeting-no-mention-hint')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '阿策' }));
    expect(change).toHaveBeenCalledWith('请说 @阿策 ');
    expect(submit).not.toHaveBeenCalled();

    rerender(<MeetingComposer
      mode="manual" members={[{ id: 'a', name: '阿策' }]} draft="@阿策 请说"
      onDraftChange={change} busy={false} onSubmit={submit}
    />);
    expect(screen.queryByTestId('meeting-no-mention-hint')).toBeNull();
  });

  it('前缀相近的非成员 @阿策助手 不当作已点名 @阿策', () => {
    render(<MeetingComposer
      mode="manual"
      members={[{ id: 'a', name: '阿策' }]}
      draft="@阿策助手 请说"
      onDraftChange={() => {}} busy={false} onSubmit={vi.fn()}
    />);
    expect(screen.getByTestId('meeting-no-mention-hint')).toBeTruthy();
  });

  it('允许助手名本身以句点结尾，与服务端精确匹配一致', () => {
    render(<MeetingComposer
      mode="manual" members={[{ id: 'a', name: 'A.' }]} draft="@A. 请说"
      onDraftChange={() => {}} busy={false} onSubmit={vi.fn()}
    />);
    expect(screen.queryByTestId('meeting-no-mention-hint')).toBeNull();
  });

  it('本轮进行中可停止，但不会结束会议；未运行时禁用', () => {
    const stop = vi.fn();
    const { rerender } = render(<MeetingComposer
      mode="manual" members={[{ id: 'a', name: '阿策' }]} draft="@阿策 请说"
      onDraftChange={() => {}} busy={false} onSubmit={vi.fn()}
      canStop onStop={stop}
    />);
    fireEvent.click(screen.getByTestId('meeting-stop-turn'));
    expect(stop).toHaveBeenCalledOnce();

    rerender(<MeetingComposer
      mode="manual" members={[{ id: 'a', name: '阿策' }]} draft="@阿策 请说"
      onDraftChange={() => {}} busy={false} onSubmit={vi.fn()}
      canStop={false} onStop={stop}
    />);
    expect((screen.getByTestId('meeting-stop-turn') as HTMLButtonElement).disabled).toBe(true);
  });

  it('all 模式不显示点名警告，按钮仍触发整轮', () => {
    const submit = vi.fn();
    render(<MeetingComposer
      mode="all" members={[{ id: 'a', name: '阿策' }]} draft="请开始"
      onDraftChange={() => {}} busy={false} onSubmit={submit}
    />);
    expect(screen.queryByTestId('meeting-no-mention-hint')).toBeNull();
    fireEvent.click(screen.getByTestId('meeting-send'));
    expect(submit).toHaveBeenCalledOnce();
  });
});
