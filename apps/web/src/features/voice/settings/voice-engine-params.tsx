'use client';

import * as React from 'react';
import {
  getAvatarSpeakerId,
  type VoiceSettings,
  type VoiceSettingsUpdateInput,
} from '@wbfm/shared/schemas';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';
import { TtsPreview } from './tts-preview';
import { CloudTtsSection } from './cloud';
import { EdgeTtsSection } from './cloud/edge-tts-section';
import { ToggleRow } from './engine-params/toggle-row';
import { TtsModelSelector } from './engine-params/tts-model-selector';

export { ToggleRow };

interface Props {
  settings: VoiceSettings;
  ttsReady: boolean;
  asrReady: boolean;
  onPatch: (patch: VoiceSettingsUpdateInput) => Promise<void>;
}

const THREAD_OPTIONS = [1, 2, 4, 8];
const SPEED_OPTIONS = [0.8, 1, 1.2, 1.5];

/** TTS/ASR 引擎参数：开关、语速、线程数、试听（即时保存） */
export function VoiceEngineParams({ settings, ttsReady, asrReady, onPatch }: Props) {
  const { t } = useI18n();
  /** 本地引擎专属项（引擎卡片/线程/音色说明）仅在本地离线模式展示，避免与在线配置混淆 */
  const localTts = settings.ttsEngine === 'sherpa_onnx' || settings.ttsEngine === 'none';
  return (
    <div className="space-y-4" data-testid="voice-engine-params">
      <div className="space-y-3 rounded-md border bg-ui-row p-3">
        <p className="text-sm font-medium">{t('voice.engine.ttsTitle')}</p>
        <ToggleRow
          id="tts-enabled"
          label={t('voice.engine.ttsToggleLabel')}
          hint={
            ttsReady
              ? t('voice.engine.ttsToggleHintReady')
              : settings.ttsEngine === 'tencent'
                ? t('voice.cloud.statusMissing')
                : t('voice.engine.ttsToggleHintNoModel', {
                    engine:
                      settings.ttsModel === 'melo'
                        ? 'MeloTTS'
                        : settings.ttsModel === 'matcha'
                          ? 'Matcha'
                          : 'Kokoro',
                  })
          }
          checked={settings.ttsEnabled}
          disabled={!ttsReady}
          onChange={(next) => void onPatch({ ttsEnabled: next })}
        />
        <div className="space-y-1.5">
          <Label>{t('voice.engine.modeLabel')}</Label>
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              {
                value: 'sherpa_onnx' as const,
                name: t('voice.engine.modeLocal'),
                hint: t('voice.engine.modeLocalHint'),
              },
              {
                value: 'tencent' as const,
                name: t('voice.engine.modeTencent'),
                hint: t('voice.engine.modeTencentHint'),
              },
              {
                value: 'edge' as const,
                name: t('voice.engine.modeEdge'),
                hint: t('voice.engine.modeEdgeHint'),
              },
            ].map((option) => {
              const selected =
                option.value === 'sherpa_onnx'
                  ? localTts
                  : settings.ttsEngine === option.value;
              return (
                <label
                  key={option.value}
                  className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 ${
                    selected ? 'border-primary/60 bg-primary/5 ring-1 ring-primary/30' : ''
                  }`}
                  data-testid={`tts-engine-mode-${option.value}`}
                >
                  <input
                    type="radio"
                    name="tts-engine-mode"
                    className="mt-0.5 h-4 w-4 shrink-0"
                    checked={selected}
                    onChange={() => void onPatch({ ttsEngine: option.value })}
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
        {settings.ttsEngine === 'tencent' && (
          <CloudTtsSection settings={settings} onPatch={onPatch} />
        )}
        {settings.ttsEngine === 'edge' && (
          <EdgeTtsSection settings={settings} onPatch={onPatch} />
        )}
        {localTts && <TtsModelSelector value={settings.ttsModel} onPatch={onPatch} />}
        <div className={`grid gap-3 ${localTts ? 'sm:grid-cols-2' : ''}`}>
          <div className="space-y-1.5">
            <Label htmlFor="tts-speed">{t('voice.engine.speedLabel')}</Label>
            <SimpleSelect
              id="tts-speed"
              value={String(settings.ttsSpeed)}
              onValueChange={(v) => void onPatch({ ttsSpeed: Number(v) })}
            >
              {SPEED_OPTIONS.map((v) => (
                <option key={v} value={v}>
                  {v}x
                </option>
              ))}
            </SimpleSelect>
          </div>
          {localTts && (
            <div className="space-y-1.5">
              <Label htmlFor="tts-threads">{t('voice.engine.threadsLabel')}</Label>
              <SimpleSelect
                id="tts-threads"
                value={String(settings.ttsNumThreads)}
                onValueChange={(v) => void onPatch({ ttsNumThreads: Number(v) })}
              >
                {THREAD_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {t('voice.engine.threadsOption', { count: v })}
                  </option>
                ))}
              </SimpleSelect>
            </div>
          )}
        </div>
        {localTts && (
          <p className="text-xs text-muted-foreground">
            {settings.ttsModel === 'melo'
              ? t('voice.engine.meloNote')
              : settings.ttsModel === 'matcha'
                ? t('voice.engine.matchaNote')
                : t('voice.engine.kokoroNote')}
          </p>
        )}
        <TtsPreview
          ready={ttsReady}
          speakerId={
            !localTts || settings.ttsModel === 'melo' || settings.ttsModel === 'matcha'
              ? 0
              : getAvatarSpeakerId(settings.avatarModelId)
          }
        />
      </div>

      <div className="space-y-3 rounded-md border bg-ui-row p-3">
        <p className="text-sm font-medium">{t('voice.engine.asrTitle')}</p>
        <ToggleRow
          id="asr-enabled"
          label={t('voice.engine.asrToggleLabel')}
          hint={asrReady ? t('voice.engine.asrToggleHintReady') : t('voice.engine.asrToggleHintNoModel')}
          checked={settings.asrEnabled}
          disabled={!asrReady}
          onChange={(next) => void onPatch({ asrEnabled: next })}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="asr-threads">{t('voice.engine.threadsLabel')}</Label>
            <SimpleSelect
              id="asr-threads"
              value={String(settings.asrNumThreads)}
              onValueChange={(v) => void onPatch({ asrNumThreads: Number(v) })}
            >
              {THREAD_OPTIONS.map((v) => (
                <option key={v} value={v}>
                  {t('voice.engine.threadsOption', { count: v })}
                </option>
              ))}
            </SimpleSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="input-mode">{t('voice.engine.inputModeLabel')}</Label>
            <SimpleSelect id="input-mode" value={settings.inputMode} disabled onValueChange={() => undefined}>
              <option value="ptt">{t('voice.engine.inputModePttOption')}</option>
            </SimpleSelect>
          </div>
        </div>
      </div>
    </div>
  );
}
