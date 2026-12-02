import { describe, expect, it } from 'vitest';
import { resolvePetSubtitle, stripStageDirections } from './pet-subtitle-priority';

describe('v6.3 M4：桌宠窗字幕入口', () => {
  it('表演台词优先于语音字幕与本地短句', () => {
    expect(
      resolvePetSubtitle({
        quiet: false,
        performance: '我在这儿。',
        speaking: true,
        voiceSubtitle: '语音。',
        localLine: '本地。',
      }),
    ).toBe('我在这儿。');
  });

  it('安静模式隐藏；舞台说明剥离', () => {
    expect(
      resolvePetSubtitle({
        quiet: true,
        performance: '我在这儿。',
        speaking: false,
        voiceSubtitle: '',
        localLine: '',
      }),
    ).toBe('');
    expect(stripStageDirections('【微笑】我在这儿。')).toBe('我在这儿。');
  });
});
