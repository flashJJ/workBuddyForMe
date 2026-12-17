'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ACTION_ACCESS, CAPABILITY_VALUES, LICENSE_VALUES, LOOP_QUALITIES, REVIEW_STATUSES,
  type MotionAsset,
} from '@wbfm/shared/schemas';
import { apiGet, apiPatch } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { SimpleSelect } from '@/components/ui/simple-select';
import {
  canSubmitReview, hasUnsafeLegacyMetadata, motionReviewPatch, reviewDraftFromMotion,
  REVIEW_USAGES, type ReviewDraft,
} from './model';
import { findCatalogEntry, playabilityLabel } from './playability';
import type { UnifiedMotionCatalog } from '@/features/avatar/motion/catalog';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function EnumSelect({ value, values, testId, onChange }: {
  value: string;
  values: readonly string[];
  testId: string;
  onChange(value: string): void;
}) {
  return (
    <SimpleSelect value={value} onValueChange={onChange} data-testid={testId}>
      {values.map((item) => <option key={item} value={item}>{item}</option>)}
    </SimpleSelect>
  );
}

export function MotionReviewDialog({ motion: initialMotion, onClose }: {
  motion: MotionAsset | null;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const [motion, setMotion] = React.useState(initialMotion);
  const [draft, setDraft] = React.useState<ReviewDraft | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [conflict, setConflict] = React.useState(false);
  const [catalogs, setCatalogs] = React.useState<Partial<Record<'vrm0' | 'vrm1', UnifiedMotionCatalog>> | null>(null);
  const generation = React.useRef(0);
  const [pendingGeneration, setPendingGeneration] = React.useState<number | null>(null);
  const pendingRef = React.useRef<number | null>(null);
  const returnFocusRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    generation.current += 1;
    setMotion(initialMotion);
    setDraft(initialMotion ? reviewDraftFromMotion(initialMotion) : null);
    setError(null);
    setConflict(false);
    pendingRef.current = null;
    setPendingGeneration(null);
    setCatalogs(null);
    if (!initialMotion) return;
    let cancelled = false;
    void Promise.all((['vrm0', 'vrm1'] as const).map(async (rig) => {
      const response = await apiGet<{ catalog: UnifiedMotionCatalog }>(`/api/motions/catalog?rig=${rig}`);
      return [rig, response.catalog] as const;
    })).then((entries) => {
      if (!cancelled) setCatalogs(Object.fromEntries(entries));
    }).catch(() => {
      if (!cancelled) setCatalogs({});
    });
    return () => { cancelled = true; };
  }, [initialMotion]);

  const mutation = useMutation({
    mutationFn: (input: ReturnType<typeof motionReviewPatch>) =>
      apiPatch(`/api/motions/${motion!.id}`, input),
    onSuccess: () => {
      if (pendingRef.current !== generation.current) return;
      pendingRef.current = null;
      setPendingGeneration(null);
      void queryClient.invalidateQueries({ queryKey: ['motions'] });
      void queryClient.invalidateQueries({ queryKey: ['motions-catalog'] });
      onClose();
    },
    onError: (reason: unknown) => {
      if (pendingRef.current !== generation.current) return;
      pendingRef.current = null;
      setPendingGeneration(null);
      setError(reason instanceof Error ? reason.message : '保存失败');
      setConflict(reason instanceof Error && reason.message.includes('更新'));
    },
  });

  const save = () => {
    if (!motion || !draft) return;
    setError(null);
    setConflict(false);
    pendingRef.current = generation.current;
    setPendingGeneration(generation.current);
    mutation.mutate(motionReviewPatch(motion, draft));
  };

  const reloadLatest = async () => {
    if (!initialMotion) return;
    const requestGeneration = generation.current;
    try {
      const response = await apiGet<{ motion: MotionAsset }>(`/api/motions/${initialMotion.id}`);
      if (requestGeneration !== generation.current) return;
      generation.current += 1;
      // 只更新乐观锁的基线；保留用户尚未提交的草稿，不静默丢弃其修改。
      setMotion((current) => current ? { ...current, updatedAt: response.motion.updatedAt } : response.motion);
      setError(null);
      setConflict(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '读取最新版本失败');
    }
  };

  const set = <K extends keyof ReviewDraft>(key: K, value: ReviewDraft[K]) => {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  };

  return (
    <Dialog open={Boolean(initialMotion)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        data-testid="motion-review-dialog"
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          returnFocusRef.current = active instanceof HTMLElement ? active : null;
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          returnFocusRef.current = null;
          if (target?.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>动作评审 · {motion?.name}</DialogTitle>
          <DialogDescription>
            仅修改本地准入与许可元数据；不能自审为 approved，也不会触发播放。保存后待机池资格按统一目录门重算（需 approved 与合格循环）。
          </DialogDescription>
        </DialogHeader>
        {motion && (
          <div className="grid gap-1 rounded border bg-ui-row p-2 text-xs" data-testid="motion-review-playability">
            {catalogs === null ? (
              <span className="text-muted-foreground">目录加载中…</span>
            ) : (['vrm0', 'vrm1'] as const).map((rig) => (
              <span key={rig}>{playabilityLabel(findCatalogEntry(catalogs[rig], motion), rig)}</span>
            ))}
          </div>
        )}
        {draft && (
          <div className="grid max-h-[55vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
            <Field label="用途 usage">
              <EnumSelect testId="motion-review-usage" value={draft.usage} values={REVIEW_USAGES}
                onChange={(value) => set('usage', value)} />
            </Field>
            <Field label="评审状态">
              <EnumSelect testId="motion-review-status" value={draft.reviewStatus}
                values={REVIEW_STATUSES.filter((value) => value !== 'approved')}
                onChange={(value) => set('reviewStatus', value)} />
            </Field>
            <Field label="循环质量">
              <EnumSelect testId="motion-review-loop" value={draft.loopQuality}
                values={LOOP_QUALITIES} onChange={(value) => set('loopQuality', value)} />
            </Field>
            <Field label="许可 ID（1–120 字符）">
              <input className="h-9 rounded-md border bg-ui-control px-2 text-sm" maxLength={120}
                value={draft.licenseId} onChange={(event) => set('licenseId', event.target.value)} />
            </Field>
            {(['vrm0', 'vrm1', 'live2d'] as const).map((rig) => (
              <Field key={rig} label={`${rig} 兼容`}>
                <EnumSelect testId={`motion-review-rig-${rig}`} value={draft[rig]}
                  values={CAPABILITY_VALUES} onChange={(value) => set(rig, value)} />
              </Field>
            ))}
            {(['commercial', 'modification', 'redistribution'] as const).map((key) => (
              <Field key={key} label={`许可 · ${key}`}>
                <EnumSelect testId={`motion-review-license-${key}`} value={draft[key]}
                  values={LICENSE_VALUES} onChange={(value) => set(key, value)} />
              </Field>
            ))}
            <fieldset className="sm:col-span-2">
              <legend className="mb-1 text-xs text-muted-foreground">使用场合 access（提交变更时至少一项）</legend>
              <div className="flex gap-4 text-xs">
                {ACTION_ACCESS.map((access) => (
                  <label key={access} className="flex items-center gap-1">
                    <input type="checkbox" checked={draft.access.includes(access)}
                      onChange={(event) => set('access', event.target.checked
                        ? [...draft.access, access]
                        : draft.access.filter((item) => item !== access))} />
                    {access}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        )}
        {motion && hasUnsafeLegacyMetadata(motion) && (
          <p className="text-xs text-destructive" role="alert">
            现有 rig/license 元数据损坏或含非法枚举；为避免覆盖原值，已禁用增量保存。请先修复/恢复该动作的 performance JSON。
          </p>
        )}
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        {conflict && (
          <Button variant="outline" size="sm" onClick={reloadLatest} data-testid="motion-review-reload">
            读取最新版本并重建草稿
          </Button>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
          <Button size="sm" disabled={!motion || !draft || pendingGeneration === generation.current ||
            !canSubmitReview(motion, draft)} data-testid="motion-review-save" onClick={save}>
            {mutation.isPending ? '保存中…' : '保存评审'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
