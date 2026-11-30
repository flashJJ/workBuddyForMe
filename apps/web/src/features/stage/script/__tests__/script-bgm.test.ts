import { describe, expect, it } from 'vitest';
import { resolveScriptBgm, SCRIPT_BGM_TRACKS } from '../script-bgm';

describe('v6.1 L5：剧本 BGM 曲目映射', () => {
  it('sound cue id 映射到内置曲目路径', () => {
    expect(resolveScriptBgm('bgm:theme-warm')).toBe('/audio/music/theme-warm.mp3');
    expect(resolveScriptBgm(' bgm:theme-song-1 ')).toBe('/audio/music/theme-song-1.mp3');
  });

  it('未登记的 id 返回 null，不抛错', () => {
    expect(resolveScriptBgm('bgm:unknown')).toBeNull();
    expect(resolveScriptBgm('sfx:bell')).toBeNull();
    expect(resolveScriptBgm('')).toBeNull();
  });

  it('所有登记项都指向 audio/music 下的 mp3', () => {
    for (const file of Object.values(SCRIPT_BGM_TRACKS)) {
      expect(file).toMatch(/^theme-[a-z0-9-]+\.mp3$/);
    }
  });
});
