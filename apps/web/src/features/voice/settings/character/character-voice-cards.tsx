'use client';

import * as React from 'react';
import { Loader2, Play } from 'lucide-react';
import {
  BUILTIN_CHARACTER_VOICE_PRESETS,
  KOKORO_VOICE_OPTIONS,
  type CharacterVoiceProfileInput,
  type VoiceSettings,
} from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  characterVoiceNameKey,
  edgeOptionValues,
  requestCharacterVoiceAudio,
  speedOptionValues,
} from './character-voice-helpers';
import { useCharacterVoiceProfiles } from './use-character-voices';

interface Props {
  settings: VoiceSettings;
  ttsReady: boolean;
}

/** v7.13：8 个内置角色声音参数卡（可覆盖音色/语速、恢复默认、保存后试听） */
export function CharacterVoiceCards({ settings, ttsReady }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const { view, loading, error, save } = useCharacterVoiceProfiles();
  const [selectedId, setSelectedId] = React.useState(() => {
    const current = BUILTIN_CHARACTER_VOICE_PRESETS.find(
      (item) => item.avatarModelId === settings.avatarModelId,
    );
    return current ? current.avatarModelId : BUILTIN_CHARACTER_VOICE_PRESETS[0]!.avatarModelId;
  });
  const [sid, setSid] = React.useState('');
  const [edge, setEdge] = React.useState('');
  const [tencent, setTencent] = React.useState('');
  const [speed, setSpeed] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);

  React.useEffect(() => {
    const profile = view?.profiles[selectedId];
    setSid(profile?.speakerSid != null ? String(profile.speakerSid) : '');
    setEdge(profile?.edgeVoice ?? '');
    setTencent(profile?.tencentVoiceType != null ? String(profile.tencentVoiceType) : '');
    setSpeed(profile?.speed != null ? String(profile.speed) : '');
  }, [selectedId, view]);

  const preset =
    view?.presets.find((item) => item.avatarModelId === selectedId) ??
    BUILTIN_CHARACTER_VOICE_PRESETS.find((item) => item.avatarModelId === selectedId)!;
  const appEngine = settings.ttsEngine;
  const appModel = settings.ttsModel;
  const appSpeed = settings.ttsSpeed;
  const appTencent = settings.tencentVoiceType;
  const showKokoro = appEngine === 'sherpa_onnx' && appModel === 'kokoro';

  const buildInput = (): CharacterVoiceProfileInput => ({
    speakerSid: sid === '' ? null : Number(sid),
    edgeVoice: edge === '' ? null : edge,
    tencentVoiceType: tencent.trim() === '' ? null : Number(tencent),
    speed: speed === '' ? null : Number(speed),
  });

  const runSave = async (profile: CharacterVoiceProfileInput | null) => {
    setSaving(true);
    try {
      await save(selectedId, profile);
      toast.success(profile === null ? t('voice.characterVoices.resetDone') : t('voice.characterVoices.saved'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('voice.characterVoices.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const playPreview = async () => {
    if (playing || saving) return;
    setPlaying(true);
    try {
      // 先保存当前草稿，再让服务端按该角色卡合成
      await save(selectedId, buildInput());
      const url = await requestCharacterVoiceAudio(
        t('voice.characterVoices.previewText'),
        selectedId,
        (status) => t('voice.preview.synthFailed', { status }),
      );
      if (!url) {
        setPlaying(false);
        return;
      }
      const audio = new Audio(url);
      const done = () => {
        URL.revokeObjectURL(url);
        setPlaying(false);
      };
      audio.onended = done;
      audio.onerror = () => {
        done();
        toast.error(t('voice.preview.playbackFailed'));
      };
      await audio.play();
    } catch (err) {
      setPlaying(false);
      toast.error(err instanceof Error ? err.message : t('voice.characterVoices.saveFailed'));
    }
  };

  const nameOf = (avatarModelId: string) => {
    const key = characterVoiceNameKey(avatarModelId);
    return key ? t(key) : avatarModelId;
  };

  return (
    <div className="space-y-3 rounded-md border bg-ui-row p-3" data-testid="character-voice-section">
      <div>
        <p className="text-sm font-medium">{t('voice.characterVoices.title')}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('voice.characterVoices.description')}
        </p>
      </div>
      {loading && !view && (
        <p className="text-xs text-muted-foreground">{t('voice.characterVoices.loading')}</p>
      )}
      {!loading && !view && (
        <p className="text-xs text-destructive">
          {error instanceof Error && error.message
            ? error.message
            : t('voice.characterVoices.loadFailed')}
        </p>
      )}
      {view && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="character-voice-profile">{t('voice.characterVoices.characterLabel')}</Label>
            <SimpleSelect
              id="character-voice-profile"
              data-testid="character-voice-select"
              value={selectedId}
              onValueChange={setSelectedId}
            >
              {view.presets.map((item) => (
                <option key={item.avatarModelId} value={item.avatarModelId}>
                  {nameOf(item.avatarModelId)}
                </option>
              ))}
            </SimpleSelect>
          </div>

          {appEngine === 'none' && (
            <p className="text-xs text-muted-foreground">{t('voice.characterVoices.engineNoneNote')}</p>
          )}
          {appEngine === 'edge' && (
            <div className="space-y-1.5">
              <Label htmlFor="character-voice-edge">{t('voice.characterVoices.edgeLabel')}</Label>
              <SimpleSelect
                id="character-voice-edge"
                data-testid="character-voice-edge"
                value={edge}
                onValueChange={setEdge}
              >
                <option value="">
                  {t('voice.characterVoices.edgeFollow', {
                    voice: preset.edgeVoice ?? settings.edgeVoice,
                  })}
                </option>
                {edgeOptionValues(edge).map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </SimpleSelect>
            </div>
          )}
          {appEngine === 'tencent' && (
            <div className="space-y-1.5">
              <Label htmlFor="character-voice-tencent">{t('voice.characterVoices.tencentLabel')}</Label>
              <input
                id="character-voice-tencent"
                type="number"
                min={0}
                max={10_000_000}
                data-testid="character-voice-tencent"
                className="h-9 w-full rounded-md border bg-ui-control px-3 text-sm"
                placeholder={t('voice.characterVoices.tencentPlaceholder', { voiceType: appTencent })}
                value={tencent}
                onChange={(event) => setTencent(event.target.value)}
              />
            </div>
          )}
          {appEngine === 'sherpa_onnx' && showKokoro && (
            <div className="space-y-1.5">
              <Label htmlFor="character-voice-sid">{t('voice.characterVoices.kokoroLabel')}</Label>
              <SimpleSelect
                id="character-voice-sid"
                data-testid="character-voice-sid"
                value={sid}
                onValueChange={setSid}
              >
                <option value="">
                  {t('voice.characterVoices.kokoroFollow', { sid: preset.speakerSid })}
                </option>
                {KOKORO_VOICE_OPTIONS.map((item) => (
                  <option key={item.sid} value={String(item.sid)}>
                    {item.voice} · sid {item.sid}
                  </option>
                ))}
              </SimpleSelect>
            </div>
          )}
          {appEngine === 'sherpa_onnx' && !showKokoro && (
            <p className="text-xs text-muted-foreground">
              {t('voice.characterVoices.singleSpeakerNote')}
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="character-voice-speed">{t('voice.characterVoices.speedLabel')}</Label>
            <SimpleSelect
              id="character-voice-speed"
              data-testid="character-voice-speed"
              value={speed}
              onValueChange={setSpeed}
            >
              <option value="">
                {t('voice.characterVoices.speedFollow', { speed: appSpeed })}
              </option>
              {speedOptionValues(speed).map((item) => (
                <option key={item} value={item}>
                  {item}×
                </option>
              ))}
            </SimpleSelect>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void runSave(buildInput())}
              data-testid="character-voice-save"
            >
              {saving ? t('voice.characterVoices.saving') : t('voice.characterVoices.save')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => void runSave(null)}
              data-testid="character-voice-reset"
            >
              {t('voice.characterVoices.reset')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving || playing || !ttsReady}
              onClick={() => void playPreview()}
              data-testid="character-voice-preview"
            >
              {playing ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="mr-1 h-3.5 w-3.5" />
              )}
              {playing ? t('voice.characterVoices.previewing') : t('voice.characterVoices.preview')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('voice.characterVoices.note')}</p>
        </>
      )}
    </div>
  );
}
