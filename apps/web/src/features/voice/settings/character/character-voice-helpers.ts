import { EDGE_TTS_VOICES } from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import { API } from '@/lib/api/endpoints';
import { withManagedHeaders } from '@/lib/api/client';

const NAME_KEYS: Readonly<Record<string, MessageKey>> = {
  haru: 'voice.characterVoices.names.haru',
  hiyori: 'voice.characterVoices.names.hiyori',
  mark: 'voice.characterVoices.names.mark',
  mao: 'voice.characterVoices.names.mao',
  wanko: 'voice.characterVoices.names.wanko',
  'vrm:builtin:xuetuan': 'voice.characterVoices.names.xuetuan',
  'vrm:builtin:rankaluli': 'voice.characterVoices.names.rankaluli',
  'vrm:builtin:feibi': 'voice.characterVoices.names.feibi',
};

const SPEED_OPTIONS = ['0.5', '0.8', '1', '1.2', '1.5', '2'] as const;

export function characterVoiceNameKey(avatarModelId: string): MessageKey | null {
  return NAME_KEYS[avatarModelId] ?? null;
}

export function speedOptionValues(current: string): string[] {
  const list: string[] = [...SPEED_OPTIONS];
  if (current && !list.includes(current)) list.push(current);
  return list;
}

export function edgeOptionValues(current: string): Array<{ value: string; label: string }> {
  const list: Array<{ value: string; label: string }> = EDGE_TTS_VOICES.map((item) => ({
    value: item.value,
    label: item.label,
  }));
  if (current && !list.some((item) => item.value === current)) {
    list.unshift({ value: current, label: current });
  }
  return list;
}

/** 请求角色试听并返回可播放的 object URL（204 无可朗读文本时返回 null） */
export async function requestCharacterVoiceAudio(
  text: string,
  avatarModelId: string,
  synthFailed: (status: number) => string,
): Promise<string | null> {
  const res = await fetch(
    API.voiceTts,
    withManagedHeaders({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, avatarModelId }),
    }),
  );
  if (res.status === 204) return null;
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null;
    throw new Error(payload?.error?.message ?? synthFailed(res.status));
  }
  return URL.createObjectURL(await res.blob());
}
