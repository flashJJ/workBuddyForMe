// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { Assistant, ProjectSummary } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { AssignHistoryDialog } from '../assign-history-dialog';

const hoisted = vi.hoisted(() => ({
  candidates: {
    total: 3,
    byAssistant: [
      { assistantId: 'a1', count: 2 },
      { assistantId: 'a2', count: 1 },
    ],
  },
  post: vi.fn(async () => ({ projectId: 'p1', moved: 2 })),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiGet: vi.fn(async (path: string) => {
      if (path.includes('/assign-conversations')) return hoisted.candidates;
      return {};
    }),
    apiPost: hoisted.post,
  };
});

const ASSISTANTS = [
  { id: 'a1', name: '通用助手' },
  { id: 'a2', name: '写作助手' },
] as unknown as Assistant[];

const PROJECT: ProjectSummary = {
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

afterEach(() => {
  hoisted.post.mockClear();
});

describe('AssignHistoryDialog（v7.41）', () => {
  it('展示候选统计，按助手筛选后显式确认并提交', async () => {
    const onOpenChange = vi.fn();
    renderWithProviders(
      <AssignHistoryDialog open project={PROJECT} assistants={ASSISTANTS} onOpenChange={onOpenChange} />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('assign-history-count')).toHaveTextContent('将归入 3 个会话'),
    );
    fireEvent.keyDown(screen.getByTestId('assign-history-assistant'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: /通用助手/ }));
    expect(screen.getByTestId('assign-history-count')).toHaveTextContent('将归入 2 个会话');

    fireEvent.click(screen.getByTestId('assign-history-confirm'));
    await waitFor(() =>
      expect(hoisted.post).toHaveBeenCalledWith('/api/projects/p1/assign-conversations', {
        assistantId: 'a1',
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
