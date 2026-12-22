'use client';

import type { ProviderModel } from '@wbfm/shared/types';
import { Label } from '@/components/ui/label';
import { NumberField } from '@/components/ui/number-field';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { AssistantFormShape } from '../assistant-form-body';
import { AssistantFallbackField } from './assistant-fallback-field';

type GenerationValues = Pick<
  AssistantFormShape,
  'temperature' | 'topP' | 'maxTokens' | 'modelId' | 'fallbackModelIds'
>;

interface Props {
  values: GenerationValues;
  models: ProviderModel[];
  onUpdate: (patch: Partial<AssistantFormShape>) => void;
}

/** 助手生成参数：温度 / topP / 最大 token / 主模型 / 备用模型链 */
export function AssistantGenerationFields({ values, models, onUpdate }: Props) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-2 gap-3">
      <NumberField
        id="assistant-temperature"
        label={t('assistants.form.temperatureLabel')}
        value={values.temperature}
        step="0.1"
        min="0"
        max="2"
        onChange={(value) => onUpdate({ temperature: value })}
      />
      <NumberField
        id="assistant-topp"
        label={t('assistants.form.topPLabel')}
        value={values.topP}
        step="0.05"
        min="0"
        max="1"
        onChange={(value) => onUpdate({ topP: value })}
      />
      <NumberField
        id="assistant-maxtokens"
        label={t('assistants.form.maxTokensLabel')}
        value={values.maxTokens}
        step="100"
        min="1"
        onChange={(value) => onUpdate({ maxTokens: value })}
      />
      <div className="space-y-1.5">
        <Label htmlFor="assistant-model">{t('assistants.form.modelLabel')}</Label>
        <SimpleSelect
          id="assistant-model"
          value={values.modelId}
          onValueChange={(v) => onUpdate({ modelId: v })}
        >
          <option value="">{t('assistants.form.modelFollowDefault')}</option>
          {models.map((model) => (
            <option key={model.id} value={model.id}>
              {t('assistants.form.modelOption', {
                displayName: model.displayName,
                modelId: model.modelId,
              })}
            </option>
          ))}
        </SimpleSelect>
      </div>
      <AssistantFallbackField
        models={models}
        primaryModelId={values.modelId}
        value={values.fallbackModelIds}
        onChange={(fallbackModelIds) => onUpdate({ fallbackModelIds })}
      />
    </div>
  );
}
