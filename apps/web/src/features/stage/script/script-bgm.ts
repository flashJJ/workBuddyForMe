import { SCRIPT_BGM_TRACKS } from '@wbfm/shared/schemas';

/**
 * v6.1 L5：剧本 sound cue → 内置曲目。
 *
 * v6.16 M3：曲目表移到 shared（舞台与生成提示词单一来源）；
 * 只放行已登记的内置曲目，未知 id 返回 null，演出继续（降级为无 BGM），不抛错。
 */

export { SCRIPT_BGM_TRACKS };

/** 舞台消费的 sound 事件：key 递增触发一次播放 */
export interface ScriptSoundCue {
  id: string;
  volume: number;
  key: number;
}

const BGM_DIR = '/audio/music/';

/** sound cue id → 资源路径；未登记返回 null */
export function resolveScriptBgm(sound: string): string | null {
  const file = SCRIPT_BGM_TRACKS[sound.trim()];
  return file ? `${BGM_DIR}${file}` : null;
}
