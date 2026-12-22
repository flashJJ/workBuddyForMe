'use client';

import { Loader2, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

export interface CharacterVoiceActionsProps {
  saving: boolean;
  playing: boolean;
  ttsReady: boolean;
  onSave: () => void;
  onReset: () => void;
  onPreview: () => void;
}

/** 角色声线保存/恢复/试听操作区（批次 19 从 character-voice-cards.tsx 外提，守 260 行预警） */
export function CharacterVoiceActions({
  saving,
  playing,
  ttsReady,
  onSave,
  onReset,
  onPreview,
}: CharacterVoiceActionsProps) {
  const { t } = useI18n();
  return (
    <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={onSave}
              data-testid="character-voice-save"
            >
              {saving ? t('voice.characterVoices.saving') : t('voice.characterVoices.save')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={onReset}
              data-testid="character-voice-reset"
            >
              {t('voice.characterVoices.reset')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving || playing || !ttsReady}
              onClick={onPreview}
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
  );
}
