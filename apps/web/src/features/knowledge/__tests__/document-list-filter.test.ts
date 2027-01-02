import { describe, expect, it } from 'vitest';
import type { DocumentRecord } from '@wbfm/shared/types';
import {
  countDocumentFilters,
  countDocumentSources,
  filterDocuments,
  isStaleDocument,
  matchesDocumentQuery,
  sortDocuments,
} from '../document-list/document-list-filter';

function doc(id: string, overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id,
    knowledgeBaseId: 'kb1',
    filename: `${id}.txt`,
    fileType: '.txt',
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
    createdAt: '2027-01-02T00:00:00.000Z',
    indexedAt: '2027-01-02T00:01:00.000Z',
    ...overrides,
  };
}

const indexed = doc('handbook', { filename: '产品手册.md' });
const webpage = doc('web', {
  filename: '发布说明.html',
  fileType: '.html',
  source: 'webpage',
  sourceUrl: 'https://example.com/release',
});
const pending = doc('pending', { filename: '待处理.pdf', status: 'pending', chunkCount: 0 });
const failed = doc('failed', {
  filename: '损坏文件.docx',
  status: 'failed',
  errorMessage: '无法解析文档',
  compileError: '编译失败原因',
});
const stale = doc('stale', {
  filename: '旧版解析.md',
  parseVersion: 0,
  chunkCount: 0,
});
const stalePending = doc('stale-pending', {
  filename: '旧版等待中.pdf',
  status: 'pending',
  parseVersion: 0,
});
const all = [indexed, webpage, pending, failed, stale, stalePending];

describe('知识库文档筛选模型（2027-01-02）', () => {
  it('多词 AND 搜索覆盖文件名/来源 URL/错误与编译信息；大小写不敏感，空白全匹配', () => {
    expect(matchesDocumentQuery(indexed, '')).toBe(true);
    expect(matchesDocumentQuery(indexed, '   ')).toBe(true);
    expect(matchesDocumentQuery(indexed, '产品')).toBe(true);
    expect(matchesDocumentQuery(webpage, '发布 RELEASE')).toBe(true);
    expect(matchesDocumentQuery(webpage, 'EXAMPLE.COM')).toBe(true);
    expect(matchesDocumentQuery(failed, '无法解析')).toBe(true);
    expect(matchesDocumentQuery(failed, '损坏 编译失败')).toBe(true);
    expect(matchesDocumentQuery(failed, '损坏 不存在')).toBe(false);
  });

  it('待重建口径：解析版本落后且不在等待/处理中；处理中的旧版本不算', () => {
    expect(isStaleDocument(stale)).toBe(true);
    expect(isStaleDocument(stalePending)).toBe(false);
    expect(isStaleDocument(pending)).toBe(false);
    expect(isStaleDocument(indexed)).toBe(false);
    expect(isStaleDocument(doc('processing-old', { status: 'processing', parseVersion: 0 }))).toBe(
      false,
    );
    expect(isStaleDocument(doc('failed-old', { status: 'failed', parseVersion: 0 }))).toBe(true);
  });

  it('状态 + 搜索组合过滤；计数只统计实际存在的状态与待重建', () => {
    expect(countDocumentFilters(all)).toEqual({
      all: 6,
      pending: 2,
      processing: 0,
      indexed: 3,
      failed: 1,
      partial: 0,
      stale: 1,
    });
    expect(filterDocuments(all, { query: '', status: 'failed' }).map((item) => item.id)).toEqual([
      'failed',
    ]);
    expect(filterDocuments(all, { query: '', status: 'stale' }).map((item) => item.id)).toEqual([
      'stale',
    ]);
    expect(
      filterDocuments(all, { query: '说明 release', status: 'indexed' }).map((item) => item.id),
    ).toEqual(['web']);
    expect(
      filterDocuments(all, { query: '旧版', status: 'pending' }).map((item) => item.id),
    ).toEqual(['stale-pending']);
    expect(filterDocuments(all, { query: '不存在', status: 'all' })).toEqual([]);
  });

  it('来源计数与来源筛选：全部/本地上传/网页剪藏，可与状态、搜索组合', () => {
    expect(countDocumentSources(all)).toEqual({ all: 6, upload: 5, webpage: 1 });
    expect(
      filterDocuments(all, { query: '', status: 'all', source: 'webpage' }).map((item) => item.id),
    ).toEqual(['web']);
    expect(
      filterDocuments(all, { query: '', status: 'all', source: 'upload' }).map((item) => item.id),
    ).toEqual(['handbook', 'pending', 'failed', 'stale', 'stale-pending']);
    expect(
      filterDocuments(all, { query: '', status: 'indexed', source: 'webpage' }).map(
        (item) => item.id,
      ),
    ).toEqual(['web']);
    expect(
      filterDocuments(all, { query: '说明 release', status: 'indexed', source: 'webpage' }).map(
        (item) => item.id,
      ),
    ).toEqual(['web']);
    expect(filterDocuments(all, { query: '', status: 'failed', source: 'webpage' })).toEqual([]);
    // 未传 source/sort 时保持原有行为与服务端顺序
    expect(filterDocuments(all, { query: '', status: 'all' }).map((item) => item.id)).toEqual([
      'handbook',
      'web',
      'pending',
      'failed',
      'stale',
      'stale-pending',
    ]);
  });

  it('排序：默认保持服务端顺序；最近上传/名称/分块最多仅在当前结果集内重排', () => {
    const sortable = [
      doc('b', { filename: 'beta.md', createdAt: '2027-01-02T00:00:00.000Z', chunkCount: 2 }),
      doc('a', { filename: 'alpha.md', createdAt: '2027-01-04T00:00:00.000Z', chunkCount: 5 }),
      doc('c', { filename: 'gamma.md', createdAt: '2027-01-03T00:00:00.000Z', chunkCount: 6 }),
      doc('d', {
        filename: 'delta.html',
        source: 'webpage',
        createdAt: '2027-01-05T00:00:00.000Z',
        chunkCount: 1,
      }),
    ];
    expect(countDocumentSources(sortable)).toEqual({ all: 4, upload: 3, webpage: 1 });
    expect(sortDocuments(sortable, 'default').map((item) => item.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(sortDocuments(sortable, 'newest').map((item) => item.id)).toEqual(['d', 'a', 'c', 'b']);
    expect(sortDocuments(sortable, 'name').map((item) => item.id)).toEqual(['a', 'b', 'd', 'c']);
    expect(sortDocuments(sortable, 'chunks').map((item) => item.id)).toEqual(['c', 'a', 'b', 'd']);
    expect(
      filterDocuments(sortable, {
        query: '',
        status: 'all',
        source: 'upload',
        sort: 'newest',
      }).map((item) => item.id),
    ).toEqual(['a', 'c', 'b']);
    expect(
      filterDocuments(sortable, {
        query: 'beta',
        status: 'all',
        source: 'all',
        sort: 'chunks',
      }).map((item) => item.id),
    ).toEqual(['b']);
  });
});
