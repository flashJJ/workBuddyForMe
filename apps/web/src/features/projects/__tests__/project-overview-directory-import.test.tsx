// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet, apiPost };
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

function renderDialog(project: ProjectSummary) {
  return renderWithProviders(
    <ProjectOverviewDialog
      open
      project={project}
      conversations={[]}
      assistants={[]}
      knowledgeBases={KNOWLEDGE_BASES}
      onOpenChange={vi.fn()}
    />,
  );
}

describe('v7.49 ProjectOverviewDialog 工作目录显式导入知识库', () => {
  it('目录可用但项目未绑定知识库时只显示导入提示且不提供勾选', async () => {
    const entries: ProjectWorkingDirectoryEntries = {
      ...STATUS,
      truncated: false,
      entries: [{ name: 'readme.md', type: 'file', size: 10 }],
    };
    apiGet.mockImplementation((url: string) =>
      url.endsWith('/entries') ? Promise.resolve(entries) : Promise.resolve(STATUS),
    );
    const user = userEvent.setup();
    renderDialog({ ...PROJECT, knowledgeBaseIds: [] });

    await user.click(await screen.findByTestId('project-overview-working-dir-preview'));
    await screen.findByTestId('project-overview-working-dir-entry-readme.md');
    expect(screen.getByTestId('project-overview-working-dir-import-no-kb')).toHaveTextContent(
      '项目尚未绑定知识库',
    );
    expect(screen.queryByTestId('project-overview-working-dir-import-submit')).toBeNull();
    expect(screen.queryByTestId('project-overview-working-dir-select-readme.md')).toBeNull();
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('已绑定知识库时可显式勾选顶层普通文件并提交导入，逐项展示结果', async () => {
    const entries: ProjectWorkingDirectoryEntries = {
      ...STATUS,
      truncated: false,
      entries: [
        { name: 'docs', type: 'directory', size: null },
        { name: 'readme.md', type: 'file', size: 2048 },
        { name: 'notes.txt', type: 'file', size: 12 },
        { name: 'empty.txt', type: 'file', size: 0 },
        { name: 'image.png', type: 'file', size: 5 },
        { name: 'shortcut', type: 'symlink', size: null },
      ],
    };
    apiGet.mockImplementation((url: string) =>
      url.endsWith('/entries') ? Promise.resolve(entries) : Promise.resolve(STATUS),
    );
    apiPost.mockResolvedValueOnce({
      knowledgeBaseId: 'kb1',
      items: [
        { name: 'readme.md', status: 'queued', documentId: 'd1', code: null, reason: null },
        { name: 'notes.txt', status: 'failed', documentId: null, code: 'duplicate', reason: null },
      ],
      imported: 1,
      failed: 1,
    });
    const user = userEvent.setup();
    renderDialog(PROJECT);

    await user.click(await screen.findByTestId('project-overview-working-dir-preview'));
    await screen.findByTestId('project-overview-working-dir-entry-readme.md');
    expect(screen.getByTestId('project-overview-working-dir-import-kb')).toHaveTextContent('产品库');
    expect(screen.queryByTestId('project-overview-working-dir-select-docs')).toBeNull();
    expect(screen.queryByTestId('project-overview-working-dir-select-empty.txt')).toBeNull();
    expect(screen.queryByTestId('project-overview-working-dir-select-image.png')).toBeNull();
    expect(screen.queryByTestId('project-overview-working-dir-select-shortcut')).toBeNull();
    const submit = screen.getByTestId('project-overview-working-dir-import-submit');
    expect(submit).toBeDisabled();

    await user.click(screen.getByTestId('project-overview-working-dir-select-readme.md'));
    await user.click(screen.getByTestId('project-overview-working-dir-select-notes.txt'));
    expect(submit).toBeEnabled();
    expect(submit).toHaveTextContent('导入所选（2）');
    await user.click(submit);

    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/api/projects/p1/working-directory/import', {
        knowledgeBaseId: 'kb1',
        names: ['readme.md', 'notes.txt'],
      }),
    );
    expect(
      await screen.findByTestId('project-overview-working-dir-import-result-readme.md'),
    ).toHaveTextContent('已加入导入队列');
    expect(
      screen.getByTestId('project-overview-working-dir-import-result-notes.txt'),
    ).toHaveTextContent('知识库中已存在相同内容的文档');
    expect(screen.getByTestId('project-overview-working-dir-import-submit')).toBeDisabled();
  });
});
