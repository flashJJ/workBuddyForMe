'use client';

import * as React from 'react';
import type { VoiceSettingsUpdateInput, VoiceTtsModel } from '@wbfm/shared/schemas';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/i18n/use-i18n';

/** 朗读引擎选择器：单选卡片，切换即时保存（服务端惰性重建引擎） */
export function TtsModelSelector(props: {
  value: VoiceTtsModel;
  onPatch: (patch: VoiceSettingsUpdateInput) => Promise<void>;
}) {
  const { t } = useI18n();
  /** v2.4 D9：默认引擎（MeloTTS）排在首位；Kokoro 作为「更多音色」备选 */
  const TTS_MODEL_OPTIONS: ReadonlyArray<{
    value: VoiceTtsModel;
    name: string;
    hint: string;
  }> = [
    {
      value: 'melo',
      name: t('voice.engine.meloName'),
      hint: t('voice.engine.meloHint'),
    },
    {
      value: 'matcha',
      name: t('voice.engine.matchaName'),
      hint: t('voice.engine.matchaHint'),
    },
    {
      value: 'kokoro',
      name: t('voice.engine.kokoroName'),
      hint: t('voice.engine.kokoroHint'),
    },
  ];

  return (
    <div className="space-y-1.5" role="radiogroup" aria-label={t('voice.engine.title')} data-testid="tts-model-selector">
      <Label>{t('voice.engine.title')}</Label>
      <div className="grid gap-2 sm:grid-cols-2">
        {TTS_MODEL_OPTIONS.map((option) => {
          const selected = props.value === option.value;
          return (
            <label
              key={option.value}
              className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 ${
                selected ? 'border-primary/60 bg-primary/5 ring-1 ring-primary/30' : ''
              }`}
              data-testid={`tts-model-option-${option.value}`}
            >
              <input
                type="radio"
                name="tts-model"
                className="mt-0.5 h-4 w-4 shrink-0"
                value={option.value}
                checked={selected}
                onChange={() => void props.onPatch({ ttsModel: option.value })}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{option.name}</span>
                <span className="block text-xs text-muted-foreground">{option.hint}</span>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
