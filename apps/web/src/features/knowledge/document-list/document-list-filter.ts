import type { DocumentRecord } from '@wbfm/shared/types';
import { DOCUMENT_PARSE_VERSION, type DocumentStatus } from '@wbfm/shared/constants';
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

export interface DocumentListQuery {
  query: string;
  status: DocumentStatusFilter;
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

/** 状态 + 搜索组合过滤；保持服务端顺序 */
export function filterDocuments(
  documents: DocumentRecord[],
  { query, status }: DocumentListQuery,
): DocumentRecord[] {
  return documents.filter((document) => {
    const statusMatch =
      status === 'all' ||
      (status === 'stale' ? isStaleDocument(document) : document.status === status);
    return statusMatch && matchesDocumentQuery(document, query);
  });
}
