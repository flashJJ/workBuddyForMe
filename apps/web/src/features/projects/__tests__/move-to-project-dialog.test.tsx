// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ProjectSummary } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { MoveToProjectDialog } from '../move-to-project-dialog';

const project = (id: string, over: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id,
  name: id,
  emoji: null,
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
  ...over,
});

/** jsdom 下 Radix Select：ArrowDown 打开面板后点击选项 */
function chooseFromSelect(testId: string, optionName: string | RegExp): void {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'ArrowDown' });
  fireEvent.click(screen.getByRole('option', { name: optionName }));
}

describe('MoveToProjectDialog', () => {
  const projects = [project('p1', { name: '论文', emoji: '📚' }), project('p2', { name: '交付' })];

  it('选择项目并确认后回传项目 id', async () => {
    const onConfirm = vi.fn();
    renderWithProviders(
      <MoveToProjectDialog
        open
        conversationTitle="会话一"
        currentProjectId={null}
        projects={projects}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByText('移动到项目')).toBeInTheDocument();
    chooseFromSelect('move-target-select', /论文/);
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('p1'));
  });

  it('选择未分组并确认后回传 null', async () => {
    const onConfirm = vi.fn();
    renderWithProviders(
      <MoveToProjectDialog
        open
        conversationTitle="会话一"
        currentProjectId="p1"
        projects={projects}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    chooseFromSelect('move-target-select', '未分组');
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(null));
  });
});
