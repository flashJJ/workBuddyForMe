// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DocumentRecord } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { DocumentList } from '../document-list';

function doc(id: string, overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id,
    knowledgeBaseId: 'kb1',
    filename: `${id}.md`,
    fileType: '.md',
    byteSize: 128,
    contentHash: 'hash',
    status: 'indexed',
    source: 'upload',
    sourceUrl: null,
    ocrStatus: null,
    ocrEngine: null,
    errorMessage: null,
    chunkCount: 1,
    parseVersion: 1,
    createdAt: '2027-01-01T00:00:00.000Z',
    indexedAt: '2027-01-01T00:01:00.000Z',
    ...overrides,
  };
}

const DOCS: DocumentRecord[] = [
  doc('handbook', { filename: '产品手册.md', createdAt: '2027-01-01T00:00:00.000Z', chunkCount: 3 }),
  doc('web', {
    filename: '发布说明.html',
    fileType: '.html',
    source: 'webpage',
    sourceUrl: 'https://example.com/release',
    createdAt: '2027-01-05T00:00:00.000Z',
    chunkCount: 5,
  }),
  doc('pending', {
    filename: '待处理.pdf',
    fileType: '.pdf',
    status: 'pending',
    createdAt: '2027-01-03T00:00:00.000Z',
    chunkCount: 0,
  }),
  doc('failed', {
    filename: '损坏文件.docx',
    fileType: '.docx',
    status: 'failed',
    errorMessage: '无法解析文档',
    createdAt: '2027-01-04T00:00:00.000Z',
    chunkCount: 0,
  }),
];

function rowIds(container: HTMLElement): Array<string | null> {
  return Array.from(container.querySelectorAll('[data-document-id]')).map((el) =>
    el.getAttribute('data-document-id'),
  );
}

/** 知识库文档列表：来源筛选 + 排序（2027-01-03） */
describe('知识库文档列表来源筛选与排序', () => {
  it('来源选项带计数；按来源/状态组合过滤，无匹配可一键清除并恢复全部', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(
      <DocumentList kbId="kb1" documents={DOCS} loading={false} />,
    );

    expect(rowIds(container)).toEqual(['handbook', 'web', 'pending', 'failed']);
    expect(screen.getByTestId('document-result-count')).toHaveTextContent('显示 4 / 4 篇');

    const sourceSelect = screen.getByTestId('document-source-filter') as HTMLSelectElement;
    expect(within(sourceSelect).getAllByRole('option').map((o) => o.textContent)).toEqual([
      '全部来源 (4)',
      '本地上传 (3)',
      '网页剪藏 (1)',
    ]);

    await user.selectOptions(sourceSelect, 'webpage');
    expect(rowIds(container)).toEqual(['web']);
    expect(screen.getByTestId('document-result-count')).toHaveTextContent('显示 1 / 4 篇');

    // 网页剪藏 + 失败状态 = 无匹配 → 清除搜索与筛选同时复位来源/状态
    await user.selectOptions(screen.getByTestId('document-status-filter'), 'failed');
    expect(screen.getByTestId('document-filtered-empty')).toBeInTheDocument();
    expect(screen.getByTestId('document-result-count')).toHaveTextContent('显示 0 / 4 篇');
    await user.click(screen.getByTestId('document-clear-filters'));
    expect(rowIds(container)).toEqual(['handbook', 'web', 'pending', 'failed']);
    expect(screen.getByTestId('document-source-filter')).toHaveValue('all');
    expect(screen.getByTestId('document-status-filter')).toHaveValue('all');
  });

  it('排序：最近上传/分块最多仅重排当前结果，恢复默认回到服务端顺序', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(
      <DocumentList kbId="kb1" documents={DOCS} loading={false} />,
    );
    const sortSelect = screen.getByTestId('document-sort') as HTMLSelectElement;
    expect(within(sortSelect).getAllByRole('option').map((o) => o.textContent)).toEqual([
      '默认排序',
      '最近上传',
      '名称 A→Z',
      '分块最多',
    ]);

    await user.selectOptions(sortSelect, 'newest');
    expect(rowIds(container)).toEqual(['web', 'failed', 'pending', 'handbook']);

    await user.selectOptions(sortSelect, 'chunks');
    expect(rowIds(container)).toEqual(['web', 'handbook', 'pending', 'failed']);

    // 排序 + 来源筛选：只在本地/网页子集内重排，结果计数仍按当前可见数
    await user.selectOptions(screen.getByTestId('document-source-filter'), 'upload');
    await user.selectOptions(sortSelect, 'newest');
    expect(rowIds(container)).toEqual(['failed', 'pending', 'handbook']);
    expect(screen.getByTestId('document-result-count')).toHaveTextContent('显示 3 / 4 篇');

    await user.selectOptions(sortSelect, 'default');
    expect(rowIds(container)).toEqual(['handbook', 'pending', 'failed']);
  });

  it('当前来源文档被移除后自动回到全部来源；切换知识库重置筛选与排序', async () => {
    const user = userEvent.setup();
    const { container, rerender } = renderWithProviders(
      <DocumentList kbId="kb1" documents={DOCS} loading={false} />,
    );
    await user.selectOptions(screen.getByTestId('document-source-filter'), 'webpage');
    expect(rowIds(container)).toEqual(['web']);

    rerender(
      <DocumentList
        kbId="kb1"
        documents={DOCS.filter((item) => item.id !== 'web')}
        loading={false}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('document-source-filter')).toHaveValue('all'),
    );
    expect(rowIds(container)).toEqual(['handbook', 'pending', 'failed']);

    await user.selectOptions(screen.getByTestId('document-source-filter'), 'upload');
    await user.selectOptions(screen.getByTestId('document-sort'), 'newest');
    rerender(<DocumentList kbId="kb2" documents={DOCS} loading={false} />);
    await waitFor(() =>
      expect(screen.getByTestId('document-source-filter')).toHaveValue('all'),
    );
    expect(screen.getByTestId('document-sort')).toHaveValue('default');
    expect(rowIds(container)).toEqual(['handbook', 'web', 'pending', 'failed']);
  });
});
