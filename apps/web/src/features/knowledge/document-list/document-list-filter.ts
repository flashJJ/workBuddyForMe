import type { DocumentRecord } from '@wbfm/shared/types';
import {
  DOCUMENT_PARSE_VERSION,
  type DocumentSource,
  type DocumentStatus,
} from '@wbfm/shared/constants';
import type { MessageKey } from '@wbfm/shared/i18n';

export type DocumentStatusFilter = 'all' | DocumentStatus | 'stale';

export const DOCUMENT_STATUS_FILTERS: readonly DocumentStatusFilter[] = [
  'all',
  'indexed',
  'processing',
  'pending',
  'partial',
  'failed',
  'stale',
];

export const DOCUMENT_STATUS_FILTER_KEYS: Record<DocumentStatusFilter, MessageKey> = {
  all: 'knowledge.documents.statusAll',
  pending: 'knowledge.documents.pending',
  processing: 'knowledge.documents.processing',
  indexed: 'knowledge.documents.indexed',
  partial: 'knowledge.documents.partial',
  failed: 'knowledge.documents.failed',
  stale: 'knowledge.documents.statusStale',
};

export type DocumentSourceFilter = 'all' | DocumentSource;

export const DOCUMENT_SOURCE_FILTERS: readonly DocumentSourceFilter[] = [
  'all',
  'upload',
  'webpage',
];

export const DOCUMENT_SOURCE_FILTER_KEYS: Record<DocumentSourceFilter, MessageKey> = {
  all: 'knowledge.documents.sourceAll',
  upload: 'knowledge.documents.sourceUpload',
  webpage: 'knowledge.documents.sourceWebpage',
};

export type DocumentSort = 'default' | 'newest' | 'name' | 'chunks';

export const DOCUMENT_SORTS: readonly DocumentSort[] = ['default', 'newest', 'name', 'chunks'];

export const DOCUMENT_SORT_KEYS: Record<DocumentSort, MessageKey> = {
  default: 'knowledge.documents.sortDefault',
  newest: 'knowledge.documents.sortNewest',
  name: 'knowledge.documents.sortName',
  chunks: 'knowledge.documents.sortChunks',
};

export interface DocumentListQuery {
  query: string;
  status: DocumentStatusFilter;
  source?: DocumentSourceFilter;
  sort?: DocumentSort;
}

const SEARCH_FIELDS: ReadonlyArray<keyof DocumentRecord> = [
  'id',
  'filename',
  'fileType',
  'source',
  'sourceUrl',
  'ocrStatus',
  'ocrEngine',
  'errorMessage',
  'compileStatus',
  'compileError',
];

/** 解析版本落后且不在处理中：待重建（与 reparse-summary 口径一致） */
export function isStaleDocument(document: DocumentRecord): boolean {
  return (
    document.parseVersion < DOCUMENT_PARSE_VERSION &&
    document.status !== 'pending' &&
    document.status !== 'processing'
  );
}

function searchText(document: DocumentRecord): string {
  return SEARCH_FIELDS.map((field) => document[field])
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join('\n')
    .toLowerCase();
}

/** 多词 AND 搜索（大小写不敏感）：文件名、类型、来源 URL、错误/编译信息、OCR 状态与 ID */
export function matchesDocumentQuery(document: DocumentRecord, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const text = searchText(document);
  return tokens.every((token) => text.includes(token));
}

export function countDocumentFilters(
  documents: DocumentRecord[],
): Record<DocumentStatusFilter, number> {
  const counts: Record<DocumentStatusFilter, number> = {
    all: documents.length,
    pending: 0,
    processing: 0,
    indexed: 0,
    failed: 0,
    partial: 0,
    stale: 0,
  };
  for (const document of documents) {
    counts[document.status] += 1;
    if (isStaleDocument(document)) counts.stale += 1;
  }
  return counts;
}

/** 来源计数（全部 / 本地上传 / 网页剪藏），用于工具栏选项与当前来源清空后的自动回退 */
export function countDocumentSources(
  documents: DocumentRecord[],
): Record<DocumentSourceFilter, number> {
  const counts: Record<DocumentSourceFilter, number> = {
    all: documents.length,
    upload: 0,
    webpage: 0,
  };
  for (const document of documents) counts[document.source] += 1;
  return counts;
}

function createdAtMs(document: DocumentRecord): number {
  const parsed = Date.parse(document.createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** 文档排序（2027-01-03）：默认保持服务端顺序；最近上传/名称/分块最多仅在当前结果集内重排 */
export function sortDocuments(documents: DocumentRecord[], sort: DocumentSort): DocumentRecord[] {
  if (sort === 'default') return documents;
  const sorted = [...documents];
  if (sort === 'newest') {
    sorted.sort((a, b) => createdAtMs(b) - createdAtMs(a));
  } else if (sort === 'name') {
    sorted.sort((a, b) =>
      a.filename.localeCompare(b.filename, 'zh-CN', { numeric: true, sensitivity: 'base' }),
    );
  } else if (sort === 'chunks') {
    sorted.sort((a, b) => b.chunkCount - a.chunkCount);
  }
  return sorted;
}

/** 搜索 + 状态 + 来源组合过滤后按 sort 排序；默认保持服务端顺序 */
export function filterDocuments(
  documents: DocumentRecord[],
  { query, status, source = 'all', sort = 'default' }: DocumentListQuery,
): DocumentRecord[] {
  const filtered = documents.filter((document) => {
    const statusMatch =
      status === 'all' ||
      (status === 'stale' ? isStaleDocument(document) : document.status === status);
    const sourceMatch = source === 'all' || document.source === source;
    return statusMatch && sourceMatch && matchesDocumentQuery(document, query);
  });
  return sortDocuments(filtered, sort);
}
