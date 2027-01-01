'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { useI18n } from '@/lib/i18n/use-i18n';
import { apiGet, apiDelete, apiPut } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import {
  buildMotionId,
  parseMotionId,
  type MotionAsset,
  type MotionAssetListResponse,
  type VoiceSettings,
  type VoiceSettingsUpdateInput,
} from '@wbfm/shared/schemas';
import {
  MOTION_ROTATION_SECONDS_DEFAULT,
  MOTION_ROTATION_SECONDS_MAX,
  MOTION_ROTATION_SECONDS_MIN,
} from '@wbfm/shared/constants';
import { AssetList } from './asset-list';
import { NumberInput } from '@/components/ui/number-input';
import { MotionReviewDialog } from './motion-review';
import {
  IdlePoolPanel, idlePoolStatus, useMotionPreview, type IdlePoolRig,
} from './motion-idle-pool';
import type { UnifiedMotionCatalog } from '@/features/avatar/motion/catalog';

/** 已导入待机动作列表管理：轮播设置 / 设为待机 / 恢复内置 / 删除 */
export function MotionList() {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const { data, isLoading } = useVisibleQuery({
    queryKey: ['motions'],
    queryFn: () => apiGet<MotionAssetListResponse>('/api/motions'),
  });

  /** 轮播配置属语音设置域 */
  const { data: settings } = useVisibleQuery({
    queryKey: QUERY_KEYS.voiceSettings,
    queryFn: () => apiGet<VoiceSettings>(API.voiceSettings),
    staleTime: 30_000,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['motions'] });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.voiceSettings });
    void queryClient.invalidateQueries({ queryKey: ['motions-catalog'] });
  };

  /** idleMotionId 与轮播配置属语音设置域，经 /api/voice/settings 落库 */
  const patchMutation = useMutation({
    mutationFn: (patch: VoiceSettingsUpdateInput) => apiPut(API.voiceSettings, patch),
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiDelete(`/api/motions/${id}`),
    onSuccess: invalidate,
  });

  const catalogVrm0 = useVisibleQuery({
    queryKey: ['motions-catalog', 'vrm0'],
    queryFn: () => apiGet<{ catalog: UnifiedMotionCatalog }>('/api/motions/catalog?rig=vrm0'),
    staleTime: 30_000,
  });
  const catalogVrm1 = useVisibleQuery({
    queryKey: ['motions-catalog', 'vrm1'],
    queryFn: () => apiGet<{ catalog: UnifiedMotionCatalog }>('/api/motions/catalog?rig=vrm1'),
    staleTime: 30_000,
  });
  const catalogs: Partial<Record<IdlePoolRig, UnifiedMotionCatalog>> = {
    ...(catalogVrm0.data ? { vrm0: catalogVrm0.data.catalog } : {}),
    ...(catalogVrm1.data ? { vrm1: catalogVrm1.data.catalog } : {}),
  };
  const preview = useMotionPreview();

  const rotationEnabled = settings?.motionRotationEnabled ?? true;
  const motionRotationSeconds = settings?.motionRotationSeconds;
  const [reviewing, setReviewing] = React.useState<MotionAsset | null>(null);
  const [secondsDraft, setSecondsDraft] = React.useState(
    String(settings?.motionRotationSeconds ?? MOTION_ROTATION_SECONDS_DEFAULT),
  );
  React.useEffect(() => {
    if (motionRotationSeconds !== undefined) setSecondsDraft(String(motionRotationSeconds));
  }, [motionRotationSeconds]);

  const motions = data?.motions ?? [];
  const selectedRef = parseMotionId(data?.selectedId ?? null);
  const currentName = selectedRef
    ? (motions.find((m) => m.fileRef === selectedRef)?.name ?? selectedRef)
    : t('avatar.motion.builtinName');

  const onDelete = (id: string, name: string) => {
    if (!window.confirm(t('avatar.motion.deleteConfirm', { name }))) return;
    deleteMutation.mutate(id);
  };

  return (
    <>
    <AssetList
      sectionTitleKey="avatar.motion.sectionTitle"
      emptyKey="avatar.motion.empty"
      testId="motion-list"
      isLoading={isLoading}
      headerExtra={
        <span className="text-xs text-muted-foreground">
          {t('avatar.motion.currentIdle')}: {currentName}
        </span>
      }
      beforeList={
        <>
          <div className="space-y-2 rounded border bg-ui-row p-2 text-xs" data-testid="motion-rotation">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-input"
                data-testid="motion-rotation-toggle"
                checked={rotationEnabled}
                disabled={patchMutation.isPending}
                onChange={(e) => patchMutation.mutate({ motionRotationEnabled: e.target.checked })}
              />
              <span className="font-medium">{t('avatar.motion.rotationLabel')}</span>
            </label>
            <p className="text-muted-foreground">{t('avatar.motion.rotationHint')}</p>
            <label className="flex items-center gap-2">
              <span className="text-muted-foreground">{t('avatar.motion.rotationSeconds')}</span>
              <NumberInput
                min={MOTION_ROTATION_SECONDS_MIN}
                max={MOTION_ROTATION_SECONDS_MAX}
                data-testid="motion-rotation-seconds"
                value={Number(secondsDraft)}
                disabled={patchMutation.isPending || !rotationEnabled}
                onValueChange={(v) => {
                  setSecondsDraft(String(v));
                  if (v !== settings?.motionRotationSeconds) {
                    patchMutation.mutate({ motionRotationSeconds: v });
                  }
                }}
              />
            </label>
          </div>

          <div
            className="flex items-center justify-between rounded border bg-ui-row p-2 text-xs"
            data-testid="motion-builtin-row"
          >
            <div>
              <div className="font-medium">{t('avatar.motion.builtinName')}</div>
              {!selectedRef && (
                <div className="text-muted-foreground">{t('avatar.motion.currentIdle')}</div>
              )}
            </div>
            <button
              type="button"
              className="rounded-md border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
              data-testid="motion-reset-builtin"
              disabled={!selectedRef || patchMutation.isPending}
              onClick={() => patchMutation.mutate({ idleMotionId: null })}
            >
              {t('avatar.motion.resetToBuiltin')}
            </button>
          </div>

          <IdlePoolPanel motions={motions} catalogs={catalogs} onReview={setReviewing} />
          {preview.message && (
            <p
              className="rounded border bg-ui-row p-2 text-xs text-muted-foreground"
              role="status"
              data-testid="motion-preview-status"
            >
              {preview.message}
            </p>
          )}
        </>
      }
      rows={motions.map((motion) => {
        const isCurrent = selectedRef === motion.fileRef;
        const previewing = preview.activeMotionId === motion.id;
        return {
          key: motion.id,
          testId: `motion-row-${motion.id}`,
          primary: motion.name,
          secondary: (
            <div className="space-y-0.5">
              <div>{Math.round(motion.byteLength / 1024)}KB</div>
              <div data-testid={`motion-idle-pool-${motion.id}`}>
                待机池 vrm0: {idlePoolStatus(catalogs.vrm0, motion).label} · vrm1:{' '}
                {idlePoolStatus(catalogs.vrm1, motion).label}
              </div>
            </div>
          ),
          actions: (
            <>
              <button
                type="button"
                className="rounded-md border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                data-testid={`motion-preview-${motion.id}`}
                disabled={!preview.canPreview}
                title={!preview.canPreview ? '仅桌面端可预览' : '在桌宠窗口试播（preview 门）'}
                onClick={() => void preview.preview(motion)}
              >
                预览
              </button>
              {previewing && (
                <button
                  type="button"
                  className="rounded-md border px-2 py-1 text-xs hover:bg-muted"
                  data-testid={`motion-preview-stop-${motion.id}`}
                  onClick={() => void preview.stopPreview()}
                >
                  停止
                </button>
              )}
              <button
                type="button"
                className="rounded-md border px-2 py-1 text-xs hover:bg-muted"
                data-testid={`motion-review-${motion.id}`}
                onClick={() => setReviewing(motion)}
              >
                评审
              </button>
              {isCurrent ? (
                <span className="rounded bg-primary px-1.5 py-0.5 text-primary-foreground">
                  {t('avatar.motion.currentIdle')}
                </span>
              ) : (
                <button
                  type="button"
                  className="rounded-md border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                  data-testid={`motion-set-idle-${motion.id}`}
                  disabled={patchMutation.isPending}
                  onClick={() =>
                    patchMutation.mutate({ idleMotionId: buildMotionId(motion.fileRef) })
                  }
                >
                  {t('avatar.motion.setAsIdle')}
                </button>
              )}
              <button
                type="button"
                className="rounded-md border px-2 py-1 text-xs hover:bg-destructive hover:text-destructive-foreground"
                data-testid={`motion-delete-${motion.id}`}
                onClick={() => onDelete(motion.id, motion.name)}
              >
                删除
              </button>
            </>
          ),
        };
      })}
    />
      <MotionReviewDialog motion={reviewing} onClose={() => setReviewing(null)} />
    </>
  );
}
