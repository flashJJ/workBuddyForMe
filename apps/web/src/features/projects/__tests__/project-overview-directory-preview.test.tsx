// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_WORKING_DIRECTORY_PREVIEW_BYTES } from '@wbfm/shared/constants';
import type {
  KnowledgeBase,
  ProjectSummary,
  ProjectWorkingDirectoryEntries,
  ProjectWorkingDirectoryStatus,
} from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ProjectOverviewDialog } from '../project-overview-dialog';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
const apiPatch = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet, apiPost, apiPatch, apiDelete };
});

const PROJECT: ProjectSummary = {
  id: 'p1',
  name: '论文',
  emoji: '📚',
  color: null,
  description: '毕业设计项目',
  instructions: '',
  defaultAssistantId: null,
  knowledgeBaseIds: ['kb1'],
  workingDirectory: 'D:\\work\\demo',
  pinned: false,
  archivedAt: null,
  conversationCount: 0,
  lastMessageAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

const KNOWLEDGE_BASES = [{ id: 'kb1', name: '产品库' }] as unknown as KnowledgeBase[];
const STATUS: ProjectWorkingDirectoryStatus = {
  workingDirectory: 'D:\\work\\demo',
  available: true,
  reason: null,
};

afterEach(() => vi.clearAllMocks());

describe('v7.50 ProjectOverviewDialog 顶层文本文件只读预览', () => {
  it('仅可预览文本文件显示预览按钮；点击才请求并展示内容，零写请求', async () => {
    const entries: ProjectWorkingDirectoryEntries = {
      ...STATUS,
      truncated: false,
      entries: [
        { name: 'docs', type: 'directory', size: null },
        { name: 'readme.md', type: 'file', size: 100 },
        { name: 'notes.txt', type: 'file', size: 20 },
        { name: 'image.png', type: 'file', size: 10 },
        { name: 'big.md', type: 'file', size: MAX_WORKING_DIRECTORY_PREVIEW_BYTES + 1 },
      ],
    };
    apiGet.mockImplementation((url: string) => {
      if (url.endsWith('/entries')) return Promise.resolve(entries);
      if (url.includes('/preview?name=notes.txt')) {
        return Promise.resolve({
          name: 'notes.txt',
          available: true,
          code: null,
          reason: null,
          size: 20,
          content: 'line one\nline two',
        });
      }
      return Promise.resolve(STATUS);
    });
    const user = userEvent.setup();
    renderWithProviders(
      <ProjectOverviewDialog
        open
        project={PROJECT}
        conversations={[]}
        assistants={[]}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={vi.fn()}
      />,
    );

    await user.click(await screen.findByTestId('project-overview-working-dir-preview'));
    await screen.findByTestId('project-overview-working-dir-entry-notes.txt');
    expect(screen.getByTestId('project-overview-working-dir-preview-file-readme.md')).toBeInTheDocument();
    expect(screen.getByTestId('project-overview-working-dir-preview-file-notes.txt')).toBeInTheDocument();
    expect(screen.queryByTestId('project-overview-working-dir-preview-file-docs')).toBeNull();
    expect(screen.queryByTestId('project-overview-working-dir-preview-file-image.png')).toBeNull();
    expect(screen.queryByTestId('project-overview-working-dir-preview-file-big.md')).toBeNull();
    expect(apiGet).not.toHaveBeenCalledWith('/api/projects/p1/working-directory/preview?name=notes.txt');

    await user.click(screen.getByTestId('project-overview-working-dir-preview-file-notes.txt'));
    expect(
      await screen.findByTestId('project-overview-working-dir-preview-content'),
    ).toHaveTextContent('line one line two');
    expect(screen.getByTestId('project-overview-working-dir-preview-title')).toHaveTextContent(
      '文件预览：notes.txt',
    );
    await waitFor(() =>
      expect(apiGet).toHaveBeenCalledWith(
        '/api/projects/p1/working-directory/preview?name=notes.txt',
      ),
    );
    expect(apiPost).not.toHaveBeenCalled();
    expect(apiPatch).not.toHaveBeenCalled();
    expect(apiDelete).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('project-overview-working-dir-preview-close'));
    expect(screen.queryByTestId('project-overview-working-dir-preview-panel')).toBeNull();
  });
});
