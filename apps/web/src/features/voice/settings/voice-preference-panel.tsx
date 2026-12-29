'use client';

import * as React from 'react';
import { useVoiceSettings } from '../use-voice-settings';
import { useVoiceModelDownloads } from './use-voice-model-downloads';
import { VoiceModelCard } from './voice-model-card';
import { VoiceEngineParams } from './voice-engine-params';
import { VoiceInputSection } from './voice-input-section';
import { VoiceQuickStart } from '../voice-quick-start';
import { AvatarSection } from './avatar-section';
import { CharacterVoiceCards } from './character/character-voice-cards';
import { ProactiveSection } from './proactive-section';
import { MicSelfTest } from './mic-self-test';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { usePanelVisible } from '@/lib/ui/panel-visibility';
import { ApiClientError } from '@/lib/api/client';
import { apiGet } from '@/lib/api/client';
import { joinDisplayPath } from '@/lib/utils/display';

const HF_MIRROR = 'https://hf-mirror.com';
const HF_OFFICIAL = 'https://huggingface.co';

/** 展示顺序：默认引擎（MeloTTS，D9）在前，快速单声 Matcha 次之 */
const TTS_DISPLAY_ORDER = ['melo', 'matcha', 'kokoro'] as const;

/** 模型下载管理（ASR 一张 + TTS 每引擎一张） */
function ModelDownloadSection() {
  const { t } = useI18n();
  const { modelStatus, settings } = useVoiceSettings();
  const downloads = useVoiceModelDownloads();
  // 语音状态接口异常/空响应时整个下载区降级不渲染（ttsModels 为必备字段）
  if (!modelStatus || !Array.isArray(modelStatus.ttsModels)) return null;

  const asrMeta = {
    name: t('voice.model.asr.name'),
    description: t('voice.model.asr.description'),
  };
  /** TTS 引擎的展示文案（顺序即设置页展示顺序：默认引擎在前） */
  const ttsMeta: Record<'melo' | 'matcha' | 'kokoro', { name: string; description: string }> = {
    kokoro: {
      name: t('voice.model.tts.kokoro.name'),
      description: t('voice.model.tts.kokoro.description'),
    },
    melo: {
      name: t('voice.model.tts.melo.name'),
      description: t('voice.model.tts.melo.description'),
    },
    matcha: {
      name: t('voice.model.tts.matcha.name'),
      description: t('voice.model.tts.matcha.description'),
    },
  };

  return (
    <div className="space-y-2" data-testid="voice-model-section">
      <p className="text-sm font-medium">{t('voice.section.models')}</p>
      <VoiceModelCard
        kind="asr"
        name={asrMeta.name}
        description={asrMeta.description}
        totalBytes={modelStatus.asrTotalBytes}
        view={downloads.viewFor('asr')}
        onStart={() => downloads.start('asr')}
        onCancel={() => downloads.cancel('asr')}
      />
      {TTS_DISPLAY_ORDER.map((model) => {
        const info = modelStatus.ttsModels.find((m) => m.model === model);
        if (!info) return null;
        const meta = ttsMeta[model];
        return (
          <VoiceModelCard
            key={model}
            kind="tts"
            testIdKey={`tts-${model}`}
            name={meta.name}
            description={meta.description}
            totalBytes={info.totalBytes}
            view={downloads.viewFor('tts', model)}
            active={settings?.ttsModel === model}
            onStart={() => downloads.start('tts', model)}
            onCancel={() => downloads.cancel('tts', model)}
          />
        );
      })}
      <p className="text-xs text-muted-foreground">
        {t('voice.section.modelsHint')}
      </p>
    </div>
  );
}

/** 下载镜像与自定义模型目录（草稿态，点保存生效） */
function StorageSection() {
  const { t } = useI18n();
  const { settings, update } = useVoiceSettings();
  const toast = useToast();
  const [dataDir, setDataDir] = React.useState('');
  const [mirror, setMirror] = React.useState(HF_MIRROR);
  const [modelsDir, setModelsDir] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const visible = usePanelVisible();

  React.useEffect(() => {
    if (settings) {
      setMirror(settings.modelMirrorBase ?? HF_MIRROR);
      setModelsDir(settings.modelsDir ?? '');
    }
  }, [settings]);
  React.useEffect(() => {
    if (!visible) return;
    void apiGet<{ dataDir: string }>('/api/system/info')
      .then((info) => setDataDir(info.dataDir))
      .catch(() => { /* 忽略：系统信息读取失败时不展示数据目录 */ });
  }, [visible]);

  if (!settings) return null;

  const dirty =
    mirror !== (settings.modelMirrorBase ?? HF_MIRROR) ||
    modelsDir.trim() !== (settings.modelsDir ?? '');

  const save = async () => {
    setSaving(true);
    try {
      await update({
        modelMirrorBase: mirror,
        modelsDir: modelsDir.trim() || null,
      });
      toast.success(t('voice.storage.saved'));
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : t('voice.storage.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-md border bg-ui-row p-3" data-testid="voice-storage-section">
      <p className="text-sm font-medium">{t('voice.storage.title')}</p>
      <div className="space-y-1.5">
        <Label htmlFor="voice-mirror">{t('voice.storage.mirrorLabel')}</Label>
        <SimpleSelect id="voice-mirror" value={mirror} onValueChange={(v) => setMirror(v)}>
          <option value={HF_MIRROR}>{t('voice.storage.mirrorCn')}</option>
          <option value={HF_OFFICIAL}>{t('voice.storage.mirrorOfficial')}</option>
        </SimpleSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="voice-models-dir">{t('voice.storage.dirLabel')}</Label>
        <input
          id="voice-models-dir"
          className="h-9 w-full rounded-md border bg-ui-control px-3 text-sm"
          placeholder={t('voice.storage.dirPlaceholder')}
          value={modelsDir}
          onChange={(e) => setModelsDir(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          {t('voice.storage.dirHint', {
            path: dataDir ? joinDisplayPath(dataDir, 'models', 'voice') : t('voice.storage.dirDefault'),
          })}
        </p>
      </div>
      <div>
        <Button type="button" size="sm" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? t('voice.storage.saving') : t('voice.storage.save')}
        </Button>
      </div>
    </div>
  );
}

/** 设置页「语音」面板：模型下载、引擎参数、试听、镜像目录、麦克风自检 */
export function VoicePreferencePanel() {
  const { t } = useI18n();
  const { settings, modelStatus, update } = useVoiceSettings();
  const toast = useToast();
  // 水合门控：以下各区块（模型状态 / settings 派生）在 SSR 与客户端首帧可能不一致，
  // 直接据此切结构会水合失配（React #418/#422）。首帧恒与 SSR 一致（仅标题），挂载后再展开。
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const patch = async (next: Parameters<typeof update>[0]) => {
    try {
      await update(next);
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : t('voice.saveFailed'));
    }
  };

  return (
    <section className="space-y-4 rounded-lg border bg-ui-card p-4" data-testid="voice-panel">
      <div>
        <h3 className="font-medium">{t('voice.section.title')}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('voice.section.description')}
        </p>
      </div>

      {/* v2.4 M3（D7 入口①）：一键开启语音对话——未就绪展开下载引导，就绪一次点击开启 */}
      {mounted && <VoiceQuickStart />}

      {mounted && <ModelDownloadSection />}

      {/* 真机基准取证（2026-10，高性能 x86 PC）：Windows「平衡」电源下
          CPU 持续功耗受限，Kokoro 合成 RTF 约 2.2（首句等待 5s+）；高性能电源下 RTF≈1.0 */}
      {mounted && (
        <p className="rounded-md border border-warning/30 bg-warning-background p-2 text-xs text-muted-foreground" data-testid="voice-power-hint">
          {t('voice.powerHint')}
        </p>
      )}

      {mounted && settings && (
        <VoiceEngineParams
          settings={settings}
          ttsReady={!!modelStatus?.ttsReady}
          asrReady={!!modelStatus?.asrReady}
          onPatch={patch}
        />
      )}

      {mounted && settings && (
        <CharacterVoiceCards settings={settings} ttsReady={!!modelStatus?.ttsReady} />
      )}

      {mounted && settings && (
        <VoiceInputSection
          settings={settings}
          asrReady={!!modelStatus?.asrReady}
          onPatch={patch}
        />
      )}

      {mounted && <StorageSection />}

      {mounted && settings && (
        <AvatarSection
          settings={settings}
          ttsReady={!!modelStatus?.ttsReady}
          onPatch={patch}
        />
      )}

      {mounted && settings && <ProactiveSection settings={settings} onPatch={patch} />}

      {mounted && (
        <div className="space-y-2 rounded-md border bg-ui-row p-3" data-testid="voice-device-section">
          <p className="text-sm font-medium">{t('voice.section.deviceTest')}</p>
          <MicSelfTest />
        </div>
      )}
    </section>
  );
}
