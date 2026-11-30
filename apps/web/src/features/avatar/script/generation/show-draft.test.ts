import { describe, expect, it } from 'vitest';
import { disallowedCueKinds } from '@wbfm/shared/schemas';
import {
  buildShowDraftPrompt,
  defaultShowProps,
  parseShowDraft,
  renderShowFromDraft,
  showCastFor,
  showDurationFor,
} from './show-draft';

const DIALOGUE_LINES = ['今天风好大', '把窗关上吧', '你冷吗', '有一点', '那喝点热的', '好呀', '我去烧水', '等你'];

function draft(title = '风大的下午', theme = '关窗喝茶', lines: string[] = DIALOGUE_LINES) {
  return { title, theme, lines };
}

describe('v6.1 L5：按 ShowType 生成演出', () => {
  it('提示词包含类型、角色与台词数量要求', () => {
    const prompt = buildShowDraftPrompt({
      showType: 'skit',
      cast: showCastFor('skit'),
      durationMs: showDurationFor('skit'),
      themeHint: '打烊前的茶',
    });
    expect(prompt.system).toContain('小品');
    expect(prompt.system).toContain('8–12');
    expect(prompt.user).toContain('xuetuan');
    expect(prompt.user).toContain('打烊前的茶');
  });

  it('解析模型输出：标题/主题/台词，台词过少或重复会被拒', () => {
    expect(parseShowDraft(JSON.stringify(draft()), 'dialogue').draft).not.toBeNull();
    expect(parseShowDraft(JSON.stringify({ title: 'x', theme: 'y', lines: ['只有一句'] }), 'dialogue').issues).not.toHaveLength(0);
    const repeated = parseShowDraft(
      JSON.stringify({ title: 'x', theme: 'y', lines: Array(8).fill('重复') }),
      'dialogue',
    );
    expect(repeated.draft).toBeNull();
    expect(repeated.issues.join()).toContain('重复');
  });

  it('渲染对话剧：套用模板并落在 dialogue 的 cue 子集内', () => {
    const rendered = renderShowFromDraft(draft(), {
      showType: 'dialogue',
      id: 'gen.show.dialogue.test',
      cast: showCastFor('dialogue'),
      durationMs: showDurationFor('dialogue'),
    });
    expect(rendered.issues).toEqual([]);
    const scene = rendered.scene!;
    expect(scene.showType).toBe('dialogue');
    expect(scene.cast).toEqual(['actor:xuetuan', 'actor:rankaluli']);
    expect(scene.beats.some((beat) => beat.cue.kind === 'speak')).toBe(true);
    expect(disallowedCueKinds(scene.beats.map((beat) => beat.cue), 'dialogue')).toEqual([]);
  });

  it('渲染小品/唱歌：带默认道具且 cue 子集合法', () => {
    const skit = renderShowFromDraft(draft(), {
      showType: 'skit',
      id: 'gen.show.skit.test',
      cast: showCastFor('skit'),
      durationMs: showDurationFor('skit'),
    });
    expect(skit.scene?.beats.some((beat) => beat.cue.kind === 'prop')).toBe(true);
    expect(disallowedCueKinds(skit.scene!.beats.map((beat) => beat.cue), 'skit')).toEqual([]);

    const song = renderShowFromDraft(draft(), {
      showType: 'song',
      id: 'gen.show.song.test',
      cast: showCastFor('song'),
      durationMs: showDurationFor('song'),
    });
    expect(song.scene?.beats.some((beat) => beat.cue.kind === 'sound')).toBe(true);
    expect(disallowedCueKinds(song.scene!.beats.map((beat) => beat.cue), 'song')).toEqual([]);
  });

  it('id 必须带 gen. 前缀；默认道具按类型决定', () => {
    const bad = renderShowFromDraft(draft(), {
      showType: 'dialogue',
      id: 'show.dialogue.test',
      cast: showCastFor('dialogue'),
      durationMs: showDurationFor('dialogue'),
    });
    expect(bad.scene).toBeNull();
    expect(bad.issues.join()).toContain('gen.');

    expect(defaultShowProps('song')).toEqual(['microphone']);
    expect(defaultShowProps('skit')).toEqual(['table', 'teacup']);
    expect(defaultShowProps('dialogue')).toBeUndefined();
  });
});
