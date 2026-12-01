'use client';

import * as React from 'react';
import {
  CAMERA_PRESETS,
  STAGE_LIGHTING_PRESETS,
  STAGE_OUTFIT_IDS,
  type CameraPreset,
  type StageLightingPreset,
  type StageOutfitId,
} from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSettings, useUpdateSettings } from '@/lib/hooks/provider';

type Draft = {
  camera: CameraPreset | null;
  lighting: StageLightingPreset | null;
  outfit: StageOutfitId;
};

const CAMERA_KEYS: Record<CameraPreset, string> = {
  wide: 'stage.preferences.cameraWide',
  medium: 'stage.preferences.cameraMedium',
  close: 'stage.preferences.cameraClose',
  'over-shoulder': 'stage.preferences.cameraOverShoulder',
  follow: 'stage.preferences.cameraFollowPreset',
};

const LIGHTING_KEYS: Record<StageLightingPreset, string> = {
  warm: 'stage.preferences.lightingWarm',
  cool: 'stage.preferences.lightingCool',
  spot: 'stage.preferences.lightingSpot',
  none: 'stage.preferences.lightingNone',
};

const OUTFIT_KEYS: Record<StageOutfitId, string> = {
  default: 'stage.preferences.outfitDefault',
  'xuetuan-night': 'stage.preferences.outfitXuetuanNight',
};

const DEFAULT_DRAFT: Draft = { camera: null, lighting: null, outfit: 'default' };

/**
 * v6.2 M4：设置页「她的舞台」——默认镜头/灯光与衣橱试点。
 *
 * 只写偏好默认值：脚本声明或导演台覆盖仍然优先。
 */
export function StagePreferencePanel() {
  const { t } = useI18n();
  const { data: settings } = useSettings();
  const update = useUpdateSettings();
  // 首帧与 SSR 保持同一份默认值，设置到达后再回填（避免 hydration 不一致）
  const [draft, setDraft] = React.useState<Draft>(DEFAULT_DRAFT);
  const stored = settings?.stagePreferences;
  const storedCamera = stored?.camera ?? null;
  const storedLighting = stored?.lighting ?? null;
  const storedOutfit = stored?.outfit ?? 'default';
  const lastStored = React.useRef<string | null>(null);

  // 只在存储值真的变化时回填：后台 refetch / 无关设置更新不覆盖未保存的编辑
  React.useEffect(() => {
    const signature = `${storedCamera ?? 'null'}|${storedLighting ?? 'null'}|${storedOutfit}`;
    if (lastStored.current === signature) return;
    lastStored.current = signature;
    setDraft({ camera: storedCamera, lighting: storedLighting, outfit: storedOutfit });
  }, [storedCamera, storedLighting, storedOutfit]);

  const save = () => update.mutate({ stagePreferences: draft });
  const reset = () => {
    const next: Draft = { camera: null, lighting: null, outfit: 'default' };
    setDraft(next);
    update.mutate({ stagePreferences: next });
  };

  return (
    <section className="space-y-4 rounded-lg border bg-ui-card p-4" data-testid="stage-preference-panel">
      <div>
        <h3 className="font-medium">{t('stage.preferences.title' as never)}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('stage.preferences.description' as never)}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{t('stage.preferences.camera' as never)}</span>
          <select
            className="h-9 rounded-md border bg-ui-control px-2 text-sm"
            data-testid="stage-pref-camera"
            value={draft.camera ?? 'follow-script'}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                camera: event.target.value === 'follow-script' ? null : (event.target.value as CameraPreset),
              }))
            }
          >
            <option value="follow-script">{t('stage.preferences.cameraFollow' as never)}</option>
            {CAMERA_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {t(CAMERA_KEYS[preset] as never)}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{t('stage.preferences.lighting' as never)}</span>
          <select
            className="h-9 rounded-md border bg-ui-control px-2 text-sm"
            data-testid="stage-pref-lighting"
            value={draft.lighting ?? 'follow-script'}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                lighting:
                  event.target.value === 'follow-script'
                    ? null
                    : (event.target.value as StageLightingPreset),
              }))
            }
          >
            <option value="follow-script">{t('stage.preferences.lightingFollow' as never)}</option>
            {STAGE_LIGHTING_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {t(LIGHTING_KEYS[preset] as never)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">{t('stage.preferences.outfit' as never)}</span>
        <select
          className="h-9 rounded-md border bg-ui-control px-2 text-sm"
          data-testid="stage-pref-outfit"
          value={draft.outfit}
          onChange={(event) =>
            setDraft((prev) => ({ ...prev, outfit: event.target.value as StageOutfitId }))
          }
        >
          {STAGE_OUTFIT_IDS.map((id) => (
            <option key={id} value={id}>
              {t(OUTFIT_KEYS[id] as never)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">{t('stage.preferences.hint' as never)}</p>

      <div className="flex items-center gap-2">
        <Button type="button" size="sm" disabled={update.isPending} onClick={save} data-testid="stage-pref-save">
          {update.isPending ? t('common.actions.saving') : t('stage.preferences.save' as never)}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={reset}>
          {t('stage.preferences.reset' as never)}
        </Button>
        {update.isSuccess && !update.isPending && (
          <span className="text-xs text-muted-foreground">{t('stage.preferences.saved' as never)}</span>
        )}
      </div>
    </section>
  );
}
