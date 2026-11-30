/**
 * v6.1 L5：剧本 sound cue → 内置曲目。
 *
 * 只放行 `public/audio/music` 下已登记的内置曲目；未知 id 返回 null，
 * 演出继续（降级为无 BGM），不抛错。
 */

/** 舞台消费的 sound 事件：key 递增触发一次播放 */
export interface ScriptSoundCue {
  id: string;
  volume: number;
  key: number;
}

const BGM_DIR = '/audio/music/';

/** cue id → 文件名（与 ASSETS-LICENSE.md 的内置曲目一致） */
export const SCRIPT_BGM_TRACKS: Readonly<Record<string, string>> = {
  'bgm:theme-warm': 'theme-warm.mp3',
  'bgm:theme-warm-romance': 'theme-warm-romance.mp3',
  'bgm:theme-calm': 'theme-calm.mp3',
  'bgm:theme-focus': 'theme-focus.mp3',
  'bgm:theme-playful': 'theme-playful.mp3',
  'bgm:theme-playful-burst': 'theme-playful-burst.mp3',
  'bgm:theme-tense': 'theme-tense.mp3',
  'bgm:theme-melancholy': 'theme-melancholy.mp3',
  'bgm:theme-song-1': 'theme-song-1.mp3',
  'bgm:theme-song-2': 'theme-song-2.mp3',
  'bgm:theme-song-3': 'theme-song-3.mp3',
};

/** sound cue id → 资源路径；未登记返回 null */
export function resolveScriptBgm(sound: string): string | null {
  const file = SCRIPT_BGM_TRACKS[sound.trim()];
  return file ? `${BGM_DIR}${file}` : null;
}
