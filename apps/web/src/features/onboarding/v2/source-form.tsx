'use client';

import * as React from 'react';
import { PROVIDER_PRESETS } from '@wbfm/shared/constants';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/i18n/use-i18n';
import { CUSTOM_PRESET_ID, type CloudQuickInput } from './use-package-setup';

interface Props {
  value: CloudQuickInput;
  onChange: (next: CloudQuickInput) => void;
  disabled?: boolean;
}

/**
 * v7.14 云端一 Key 表单：默认厂商预设只填 API Key（Base URL/模型自动带入）；
 * 名称/地址/模型 ID 折叠在“自定义厂商”里，不打扰普通用户。
 */
export function CloudQuickForm({ value, onChange, disabled }: Props) {
  const { t } = useI18n();
  const preset = PROVIDER_PRESETS.find((item) => item.id === value.presetId) ?? null;
  const isCustom = !preset;
  const patch = (partial: Partial<CloudQuickInput>) => onChange({ ...value, ...partial });

  return (
    <div className="space-y-3" data-testid="ob2-cloud-form">
      <div className="space-y-1">
        <Label htmlFor="ob2-cloud-vendor">{t('onboarding.v2.vendor')}</Label>
        <select
          id="ob2-cloud-vendor"
          value={value.presetId}
          disabled={disabled}
          onChange={(event) => patch({ presetId: event.target.value })}
          className="flex h-9 w-full rounded-md border border-input bg-ui-control px-3 py-1 text-sm"
          data-testid="ob2-cloud-vendor"
        >
          {PROVIDER_PRESETS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
          <option value={CUSTOM_PRESET_ID}>{t('onboarding.v2.customVendor')}</option>
        </select>
      </div>

      {isCustom && (
        <div className="space-y-2 rounded-md border bg-ui-row p-3">
          <div className="space-y-1">
            <Label htmlFor="ob2-custom-name">{t('onboarding.v2.customName')}</Label>
            <Input
              id="ob2-custom-name"
              value={value.customName}
              disabled={disabled}
              onChange={(event) => patch({ customName: event.target.value })}
              placeholder={t('onboarding.v2.customNamePlaceholder')}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ob2-custom-url">{t('onboarding.v2.customBaseUrl')}</Label>
            <Input
              id="ob2-custom-url"
              value={value.customBaseUrl}
              disabled={disabled}
              onChange={(event) => patch({ customBaseUrl: event.target.value })}
              placeholder="https://api.example.com/v1"
              dir="ltr"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ob2-custom-model">{t('onboarding.v2.customModelId')}</Label>
            <Input
              id="ob2-custom-model"
              value={value.customModelId}
              disabled={disabled}
              onChange={(event) => patch({ customModelId: event.target.value })}
              placeholder={t('onboarding.v2.customModelPlaceholder')}
              dir="ltr"
            />
          </div>
        </div>
      )}

      <div className="space-y-1">
        <Label htmlFor="ob2-cloud-key">{t('onboarding.v2.apiKey')}</Label>
        <Input
          id="ob2-cloud-key"
          type="password"
          autoComplete="new-password"
          value={value.apiKey}
          disabled={disabled}
          onChange={(event) => patch({ apiKey: event.target.value })}
          placeholder={t('onboarding.v2.apiKeyPlaceholder')}
          dir="ltr"
        />
        {preset && (
          <p className="text-xs text-muted-foreground">
            <a href={preset.keyUrl} target="_blank" rel="noreferrer" className="underline">
              {t('onboarding.provider.presets.keyLink')}
            </a>
            {' · '}
            {preset.baseUrl}
          </p>
        )}
      </div>
    </div>
  );
}
