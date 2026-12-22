'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DocumentReparseBatchStatus } from '@wbfm/core/services';
import type {
  ContentPackImportResult,
  DocumentRecord,
  KnowledgeBase,
} from '@wbfm/shared/types';
import { apiDelete, apiPatch, apiPost, apiUpload } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

export interface KnowledgeBaseBody {
  name: string;
  description?: string;
  chunkSize?: number;
  chunkOverlap?: number;
}

export function useKnowledgeMutations() {
  const qc = useQueryClient();
  const invalidateKb = () => qc.invalidateQueries({ queryKey: QUERY_KEYS.knowledgeBases });

  return {
    create: useMutation({
      mutationFn: (body: KnowledgeBaseBody) => apiPost<KnowledgeBase>(API.knowledgeBases, body),
      onSuccess: invalidateKb,
    }),
    update: useMutation({
      mutationFn: ({ id, body }: { id: string; body: Partial<KnowledgeBaseBody> }) =>
        apiPatch<KnowledgeBase>(API.knowledgeBase(id), body),
      onSuccess: invalidateKb,
    }),
    remove: useMutation({
      mutationFn: (id: string) => apiDelete<{ id: string }>(API.knowledgeBase(id)),
      onSuccess: invalidateKb,
    }),
    uploadDocument: useMutation({
      mutationFn: ({ kbId, file }: { kbId: string; file: File }) => {
        const form = new FormData();
        form.append('file', file);
        return apiUpload<DocumentRecord>(API.documents(kbId), form);
      },
      onSuccess: (_data, variables) =>
        qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(variables.kbId) }),
    }),
    /** v2.18 M4：导入内容包（建库 + 注册文档；索引在后台继续） */
    importContentPack: useMutation({
      mutationFn: (id: string) =>
        apiPost<ContentPackImportResult>(API.contentPackImport, { id }),
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.contentPacks });
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.knowledgeBases });
      },
    }),
    clipDocument: useMutation({
      mutationFn: ({ kbId, url }: { kbId: string; url: string }) =>
        apiPost<DocumentRecord>(API.clip(kbId), { url }),
      onSuccess: (_data, variables) =>
        qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(variables.kbId) }),
    }),
    deleteDocument: useMutation({
      mutationFn: (input: { kbId: string; documentId: string }) =>
        apiDelete<{ id: string }>(API.document(input.documentId)),
      onSuccess: (_data, variables) =>
        qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(variables.kbId) }),
    }),
    /** v2.19：手动重建结构/分块/索引 */
    reparseDocument: useMutation({
      mutationFn: (input: { kbId: string; documentId: string }) =>
        apiPost<{ queued: true }>(API.documentReparse(input.documentId), {}),
      onSuccess: (_data, variables) => {
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(variables.kbId) });
        void qc.invalidateQueries({
          queryKey: QUERY_KEYS.documentStructure(variables.documentId),
        });
      },
    }),
    /** v2.29：批量重解析队列动作 */
    reparseBatch: useMutation({
      mutationFn: (input: {
        kbId: string;
        action: 'start' | 'pause' | 'resume' | 'cancel';
      }) =>
        apiPost<DocumentReparseBatchStatus>(API.kbReparseBatch(input.kbId), {
          action: input.action,
        }),
      onSuccess: (_data, variables) => {
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.kbReparseBatch(variables.kbId) });
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(variables.kbId) });
      },
    }),
    /** v1.3 M4：触发编译（入队即返回） */
    compile: useMutation({
      mutationFn: (input: { kbId: string; scope: 'new' | 'all' }) =>
        apiPost<{ queued: number; skipped: number }>(API.kbCompile(input.kbId), {
          scope: input.scope,
        }),
      onSuccess: (_data, variables) => {
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.kbCompileStatus(variables.kbId) });
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(variables.kbId) });
      },
    }),
    compileCancel: useMutation({
      mutationFn: (kbId: string) =>
        apiPost<{ dropped: number; aborted: boolean }>(API.kbCompileCancel(kbId), {}),
      onSuccess: (_data, kbId) => {
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.kbCompileStatus(kbId) });
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.documents(kbId) });
      },
    }),
  };
}
