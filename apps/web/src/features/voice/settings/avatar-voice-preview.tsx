'use client';

import * as React from 'react';
import { Loader2, Play } from 'lucide-react';
import { useI18n } from '@/lib/i18n/use-i18n';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { ApiClientError, withManagedHeaders } from '@/lib/api/client';
import { API } from '@/lib/api/endpoints';
import { useVoicePreviewPlayer } from './preview/use-voice-preview-player';

/** 角色声线试听：按绑定 sid 合成 WAV 并播放 */
export function AvatarVoicePreview(props: { sid: number; ready: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [preparing, setPreparing] = React.useState(false);
  const { playing, play: playAudio, stop, isAlive } = useVoicePreviewPlayer();
  const busy = preparing || playing;

  React.useEffect(() => {
    stop();
  }, [props.sid, stop]);

  const play = async () => {
    if (busy) return;
    setPreparing(true);
    try {
      const res = await fetch(
        API.voiceTts,
        withManagedHeaders({
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: t('voice.avatar.previewText'), speakerId: props.sid }),
        }),
      );
      if (res.status === 204) return;
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        throw new Error(payload?.error?.message ?? t('voice.preview.synthFailed', { status: res.status }));
      }
      const blob = await res.blob();
      if (!isAlive()) return;
      const url = URL.createObjectURL(blob);
      await playAudio(url, () => toast.error(t('voice.preview.playbackFailed')));
    } catch (err) {
      if (isAlive()) {
        toast.error(err instanceof ApiClientError ? err.message : (err as Error).message);
      }
    } finally {
      if (isAlive()) setPreparing(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 shrink-0"
      disabled={!props.ready || busy}
      onClick={() => void play()}
      data-testid="avatar-voice-preview"
    >
      {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Play className="mr-1 h-3.5 w-3.5" />}
      {t('voice.avatar.previewButton')}
    </Button>
  );
}
