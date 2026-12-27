import { describe, expect, it } from 'vitest';
import type { Assistant } from '@wbfm/shared/types';
import { buildSystemPrompt } from '../prompt';

const assistant = { systemPrompt: '你是助手。', expressionEnabled: false } as Assistant;

describe('observationBlock（v7.67 M3 短 TTL 场景注入顺序）', () => {
  it('观察摘要块位于结构化事实之后、摘要之前', () => {
    const prompt = buildSystemPrompt(assistant, null, '早期摘要', null, null, null, {
      factsBlock: '事实A',
      observationBlock: '【最近观察到的屏幕】\n摘要：用户在填写报销单',
    });
    expect(prompt).toContain('用户在填写报销单');
    expect(prompt.indexOf('事实A')).toBeLessThan(prompt.indexOf('【最近观察到的屏幕】'));
    expect(prompt.indexOf('【最近观察到的屏幕】')).toBeLessThan(prompt.indexOf('早期摘要'));
  });

  it('未提供/空观察块时不注入', () => {
    const prompt = buildSystemPrompt(assistant, null, null, null, null, null, {
      observationBlock: '   ',
    });
    expect(prompt).not.toContain('最近观察到的屏幕');
  });
});
