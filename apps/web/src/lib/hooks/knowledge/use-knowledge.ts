'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import type { ConflictItem, DuplicatePair } from '@wbfm/core/knowledge';
import type {
  DocumentReparseBatchStatus,
  DocumentStructureView,
  FigureSummary,
} from '@wbfm/core/services';
import type {
  ContentPackSummary,
  ContentPackUpdateCheck,
  DocumentComparisonResult,
  DocumentRecord,
  KnowledgeBase,
} from '@wbfm/shared/types';
import { apiGet, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

export { useKnowledgeMutations } from './use-knowledge-mutations';
export type { KnowledgeBaseBody } from './use-knowledge-mutations';

export function useKnowledgeBases() {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.knowledgeBases,
    queryFn: () => apiGet<KnowledgeBase[]>(API.knowledgeBases),
  });
}

/** v2.18 M4：示例内容包清单（含已导入状态） */
export function useContentPacks() {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.contentPacks,
    queryFn: () => apiGet<ContentPackSummary[]>(API.contentPacks),
  });
}

/** v2.30：手动检查内容包更新（不自动更新、不改动已导入内容） */
export function useContentPackUpdateCheck() {
  return useMutation({
    mutationFn: (id: string) => apiGet<ContentPackUpdateCheck>(API.contentPackUpdateCheck(id)),
  });
}

export function useDocuments(kbId: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.documents(kbId ?? '_'),
    queryFn: () => apiGet<DocumentRecord[]>(API.documents(kbId!)),
    enabled: Boolean(kbId),
    refetchInterval: (query) =>
      query.state.data?.some((doc) => doc.status === 'pending' || doc.status === 'processing')
        ? 1500
        : false,
  });
}

/** v2.19：文档结构预览（页/章节/表格/警告），随文档重建重新拉取 */
export function useDocumentStructure(documentId: string | null, enabled = true) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.documentStructure(documentId ?? '_'),
    queryFn: () => apiGet<DocumentStructureView>(API.documentStructure(documentId!)),
    enabled: Boolean(documentId) && enabled,
  });
}

/** v2.29：批量重解析队列状态；运行中轮询，暂停/完成后停止 */
export function useReparseBatchStatus(kbId: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.kbReparseBatch(kbId ?? '_'),
    queryFn: () => apiGet<DocumentReparseBatchStatus>(API.kbReparseBatch(kbId!)),
    enabled: Boolean(kbId),
    refetchInterval: (query) => (query.state.data?.state === 'running' ? 1500 : false),
  });
}

export interface DocumentComparisonInput {
  leftDocumentId: string;
  rightDocumentId: string;
  format: 'md' | 'html';
  locale: 'zh' | 'en';
}

/** v2.19 M4：按需解读图注/图表（未配置视觉模型时由 API 返回 422） */
export function useFigureSummary() {
  return useMutation({
    mutationFn: (input: { documentId: string; blockId: string }) =>
      apiPost<FigureSummary>(API.documentFigureSummary(input.documentId), {
        blockId: input.blockId,
      }),
  });
}

/** v2.19：跨文档对比产物（生成即返回产物引用与统计） */
export function useDocumentComparison() {
  return useMutation({
    mutationFn: (input: DocumentComparisonInput) =>
      apiPost<DocumentComparisonResult>(API.documentCompare, input),
  });
}

/** v1.3 M3：知识冲突待裁决 + 疑似重复文档建议（只读，按需启用） */
export function useKnowledgeGovernance(kbId: string | null) {
  const conflicts = useVisibleQuery({
    queryKey: [...QUERY_KEYS.kbGovernance(kbId ?? '_'), 'conflicts'],
    queryFn: () => apiGet<{ conflicts: ConflictItem[] }>(API.kbConflicts(kbId!)),
    enabled: Boolean(kbId),
  });
  const duplicates = useVisibleQuery({
    queryKey: [...QUERY_KEYS.kbGovernance(kbId ?? '_'), 'duplicates'],
    queryFn: () => apiGet<{ duplicates: DuplicatePair[] }>(API.kbDuplicates(kbId!)),
    enabled: Boolean(kbId),
  });
  return { conflicts, duplicates };
}

/** v1.3 M4：编译状态总览（counts=DB 真源；progress=队列内存态，可能为 null） */
export interface CompileStatusSnapshot {
  counts: {
    queued: number;
    running: number;
    ready: number;
    failed: number;
    skipped: number;
  };
  progress: {
    kbId: string;
    running: boolean;
    currentDocumentId: string | null;
    done: number;
    failed: number;
    total: number;
  } | null;
}

/** 编译状态查询：运行/排队中 2s 轮询兜底（主通道为 SSE） */
export function useCompileStatus(kbId: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.kbCompileStatus(kbId ?? '_'),
    queryFn: () => apiGet<CompileStatusSnapshot>(API.kbCompileStatus(kbId!)),
    enabled: Boolean(kbId),
    refetchInterval: (query) => {
      const counts = query.state.data?.counts;
      return counts && (counts.queued > 0 || counts.running > 0) ? 2000 : false;
    },
  });
}

/** 编译进度 SSE：任一事件到达即失效状态与文档查询（EventSource 断线自动重连） */
export function useCompileEvents(kbId: string | null) {
  const qc = useQueryClient();
  React.useEffect(() => {
    if (!kbId) return;
    const token = (globalThis as { window?: { wbfm?: { token?: string } } }).window?.wbfm?.token;
    const url = `${API.kbCompileEvents(kbId)}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
    const es = new EventSource(url);
    const invalidate = () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.kbCompileStatus(kbId) });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(kbId) });
    };
    es.addEventListener('compile', invalidate);
    return () => {
      es.close();
    };
  }, [kbId, qc]);
}
