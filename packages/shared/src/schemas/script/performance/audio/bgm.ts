/**
 * v6.16 M3：内置曲目单一来源。
 *
 * 舞台 BGM（sound cue）与生成提示词的导演轨道共用这份表；
 * 新增曲目只改这里，提示词目录自动生效。
 */

/** cue id → public/audio/music 下的文件名（与 ASSETS-LICENSE.md 一致） */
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

/** 已登记曲目 id（提示词与目录派生用） */
export const SCRIPT_BGM_IDS: readonly string[] = Object.keys(SCRIPT_BGM_TRACKS);
