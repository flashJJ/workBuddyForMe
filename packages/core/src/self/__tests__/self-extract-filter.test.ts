import { describe, expect, it } from 'vitest';
import {
  hitsSensitiveAttribute,
  isAcceptableSelfMemory,
  isFirstPersonSelfMemory,
  isSimilarSelfContent,
  normalizeSelfContent,
} from '../extract/self-extract-filter';

describe('v5.8 自我记忆内容红线', () => {
  it('只接受第一人称「我」的经历', () => {
    expect(isFirstPersonSelfMemory('我陪他把报错追到深夜。')).toBe(true);
    expect(isFirstPersonSelfMemory('用户喜欢猫。')).toBe(false);
    expect(isFirstPersonSelfMemory('他今天很累。')).toBe(false);
    expect(isFirstPersonSelfMemory('今天天气不错。')).toBe(false);
    expect(isFirstPersonSelfMemory(`我${'很'.repeat(90)}`)).toBe(false);
  });

  it('用户敏感属性命中即丢；她自己的情绪保留', () => {
    expect(hitsSensitiveAttribute('他最近在吃抗抑郁的药')).toBe(true);
    expect(isAcceptableSelfMemory('用户对花生过敏。')).toBe(false);
    expect(isAcceptableSelfMemory('我今天有点焦虑，但陪他把问题解决了。')).toBe(true);
  });

  it('归一化忽略空白与标点，相似判断用于同主体去重', () => {
    expect(normalizeSelfContent('我 陪他，改 bug！')).toBe('我陪他改bug');
    expect(
      isSimilarSelfContent('我陪他把报错追到深夜。', '我陪他把报错追到深夜'),
    ).toBe(true);
    expect(isSimilarSelfContent('我喜欢白米饭。', '我答应过少插话。')).toBe(false);
  });
});
