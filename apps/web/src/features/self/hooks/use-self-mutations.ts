'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  SelfDesire,
  SelfDesireKind,
  SelfDesireStatus,
  SelfImportResult,
  SelfMemory,
  SelfProfile,
  SelfReflection,
  SelfStrategy,
} from '@wbfm/shared/types';
import { apiDelete, apiPatch, apiPost, withManagedHeaders } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

export interface SelfReflectResult {
  reflection: SelfReflection | null;
  applied: boolean;
  reason: string;
}

export type SelfProfilePatch = Partial<{
  displayName: string;
  selfReference: string | null;
  origin: string | null;
  traits: string[];
  likes: string[];
  dislikes: string[];
  boundaries: string[];
  status: 'active' | 'paused';
}>;

/** 全部写操作：成功后统一失效 `['self']` 前缀，概览与各列表一起刷新 */
export function useSelfMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: QUERY_KEYS.self });

  return {
    updateProfile: useMutation({
      mutationFn: (body: SelfProfilePatch) => apiPatch<{ profile: SelfProfile }>(API.self, body),
      onSuccess: invalidate,
    }),
    reset: useMutation({
      mutationFn: () =>
        apiPost<{ archivedMemories: number; archivedDesires: number; resetNarrative: boolean }>(
          API.selfReset,
          { confirm: true },
        ),
      onSuccess: invalidate,
    }),
    importSelf: useMutation({
      mutationFn: (payload: unknown) =>
        apiPost<{ result: SelfImportResult }>(API.selfImport, payload),
      onSuccess: invalidate,
    }),
    awaken: useMutation({
      mutationFn: () =>
        apiPost<{ profile: SelfProfile; created: boolean; say: string | null }>(API.selfAwaken),
      onSuccess: invalidate,
    }),
    memoryAction: useMutation({
      mutationFn: ({ id, action }: { id: string; action: 'confirm' | 'archive' | 'promote' }) =>
        apiPatch<{ memory: SelfMemory }>(API.selfMemory(id), { action }),
      onSuccess: invalidate,
    }),
    deleteMemory: useMutation({
      mutationFn: (id: string) => apiDelete<{ deleted: boolean }>(API.selfMemory(id)),
      onSuccess: invalidate,
    }),
    addDesire: useMutation({
      mutationFn: (body: { kind: SelfDesireKind; content: string; intensity?: number }) =>
        apiPost<{ desire: SelfDesire }>(API.selfDesires, body),
      onSuccess: invalidate,
    }),
    patchDesire: useMutation({
      mutationFn: ({
        id,
        status,
        intensity,
      }: {
        id: string;
        status: Exclude<SelfDesireStatus, 'expired'>;
        intensity?: number;
      }) => apiPatch<{ desire: SelfDesire }>(API.selfDesire(id), { status, intensity }),
      onSuccess: invalidate,
    }),
    reflect: useMutation({
      mutationFn: (force?: boolean) => apiPost<SelfReflectResult>(API.selfReflect, { force }),
      onSuccess: invalidate,
    }),
    applyReflection: useMutation({
      mutationFn: (id: string) =>
        apiPost<{ reflection: SelfReflection; profile: SelfProfile | null }>(
          API.selfReflectionApply(id),
        ),
      onSuccess: invalidate,
    }),
    rejectReflection: useMutation({
      mutationFn: (id: string) =>
        apiPost<{ rejected: boolean }>(API.selfReflectionReject(id)),
      onSuccess: invalidate,
    }),
    retireStrategy: useMutation({
      mutationFn: (id: string) =>
        apiPatch<{ strategy: SelfStrategy }>(API.selfStrategy(id), { status: 'retired' }),
      onSuccess: invalidate,
    }),
    updateStrategy: useMutation({
      mutationFn: ({
        id,
        ...body
      }: {
        id: string;
        statement?: string;
        locked?: boolean;
        status?: 'active' | 'retired';
      }) => apiPatch<{ strategy: SelfStrategy }>(API.selfStrategy(id), body),
      onSuccess: invalidate,
    }),
  };
}

/** 导出为附件流（带托管令牌），浏览器侧触发下载 */
export async function downloadSelfExport(format: 'json' | 'md'): Promise<void> {
  const response = await fetch(`${API.selfExport}?format=${format}`, withManagedHeaders());
  if (!response.ok) throw new Error('导出失败');
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') ?? '';
  const matched = /filename="([^"]+)"/.exec(disposition);
  const filename = matched?.[1] ?? `wbfm-self.${format}`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
