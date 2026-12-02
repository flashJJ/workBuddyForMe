import { describe, expect, it } from 'vitest';
import {
  isStageDirectionFragment,
  resolvePetSubtitle,
  stripStageDirections,
} from './subtitle';

/** 50 条完整句抽样：句末必须有终止标点，避免「之后每次出场，」这类半句 */
const STEMS = [
  '今天过得怎么样',
  '我刚泡了茶',
  '你想听我讲个故事吗',
  '外面下雨了',
  '记得早点休息',
  '我在桌边等你',
  '刚刚看到一只猫',
  '晚饭吃了吗',
  '工作别太累',
  '明天见',
];
const SENTENCES = STEMS.flatMap((stem) => [
  `${stem}。`,
  `${stem}？`,
  `${stem}！`,
  `${stem}…`,
  `${stem}呀。`,
]);

describe('v6.3 M4：桌宠字幕口径', () => {
  it('50 条语音字幕抽样：完整句原样显示，不出现半句', () => {
    expect(SENTENCES).toHaveLength(50);
    for (const sentence of SENTENCES) {
      const text = resolvePetSubtitle({
        quiet: false,
        performance: '',
        speaking: true,
        voiceSubtitle: sentence,
        localLine: '',
      });
      expect(text).toBe(sentence);
      expect(/[。！？!?…]$/.test(text)).toBe(true);
    }
  });

  it('优先级：表演台词 > 语音字幕 > 本地短句', () => {
    expect(
      resolvePetSubtitle({
        quiet: false,
        performance: '我在呢。',
        speaking: true,
        voiceSubtitle: '语音字幕。',
        localLine: '本地短句。',
      }),
    ).toBe('我在呢。');
    expect(
      resolvePetSubtitle({
        quiet: false,
        performance: '',
        speaking: true,
        voiceSubtitle: '语音字幕。',
        localLine: '本地短句。',
      }),
    ).toBe('语音字幕。');
    expect(
      resolvePetSubtitle({
        quiet: false,
        performance: '',
        speaking: false,
        voiceSubtitle: '旧字幕。',
        localLine: '本地短句。',
      }),
    ).toBe('本地短句。');
    expect(
      resolvePetSubtitle({
        quiet: true,
        performance: '我在呢。',
        speaking: true,
        voiceSubtitle: '语音字幕。',
        localLine: '本地短句。',
      }),
    ).toBe('');
  });

  it('舞台说明 / 选项 / 分隔线识别与剥离', () => {
    for (const text of ['【微笑】', '【叹气】', 'A. 去看看', 'B、等一下', '——', '---']) {
      expect(isStageDirectionFragment(text)).toBe(true);
    }
    expect(isStageDirectionFragment('我在呢。')).toBe(false);
    expect(isStageDirectionFragment('【微笑】我在呢。')).toBe(false);
    expect(stripStageDirections('【微笑】我在呢。')).toBe('我在呢。');
    expect(stripStageDirections('【微笑】【叹气】')).toBe('');
    expect(stripStageDirections('普通台词')).toBe('普通台词');
  });
});
