// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { TaskStartForm } from './task-start-form';

const mutateAsync = vi.hoisted(() => vi.fn(async () => ({ id: 'run-1' })));

vi.mock('@/lib/hooks/tasks', () => ({
  useTaskMutations: () => ({ create: { mutateAsync, isPending: false } }),
}));
vi.mock('@/lib/hooks/provider', () => ({
  useSettings: () => ({ data: { agentPolicy: { defaultMode: 'confirm_each' } } }),
}));

const CONVERSATION = {
  id: 'c1',
  assistantId: 'a1',
  title: '项目会话',
  projectId: 'p1',
  kind: 'work',
  lastMessageAt: null,
  summary: null,
  summaryTurns: 0,
  modelId: null,
  pinned: false,
  archivedAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

function renderForm(projectWorkingDirectory: string | null) {
  return renderWithProviders(
    <TaskStartForm
      conversations={[CONVERSATION as never]}
      conversationId="c1"
      onConversationChange={vi.fn()}
      onCreated={vi.fn()}
      projectWorkingDirectory={projectWorkingDirectory}
    />,
  );
}

describe('TaskStartForm · 项目工作目录（v7.42 M3）', () => {
  beforeEach(() => mutateAsync.mockClear());

  it('项目未绑定工作目录时不显示引用按钮', () => {
    renderForm(null);
    expect(screen.queryByTestId('task-use-project-workspace')).toBeNull();
  });

  it('点击引用按钮只填入工作目录，不自动提交也不绕过执行模式', async () => {
    renderForm('D:\\work\\demo');
    expect(screen.getByTestId('task-project-workspace-path')).toHaveTextContent('D:\\…\\demo');
    const workspaceInput = screen.getByLabelText('工作目录路径') as HTMLInputElement;
    expect(workspaceInput.value).toBe('');
    expect(screen.getByTestId('task-use-project-workspace')).toHaveTextContent('使用项目工作目录');

    fireEvent.click(screen.getByTestId('task-use-project-workspace'));
    expect(workspaceInput.value).toBe('D:\\work\\demo');
    expect(mutateAsync).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('task-goal-input'), { target: { value: '整理资料' } });
    fireEvent.click(screen.getByRole('button', { name: /开始/ }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId: 'c1',
          goal: '整理资料',
          workspacePath: 'D:\\work\\demo',
          permissionMode: 'confirm_each',
        }),
      ),
    );
  });
});
