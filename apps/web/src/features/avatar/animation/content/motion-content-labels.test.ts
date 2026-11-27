import { describe, expect, it } from 'vitest';
import { fallbackMotionLabel, motionContentLabel } from './motion-content-labels';

describe('动效内容展示名', () => {
  it('中文界面显示中文名', () => {
    expect(motionContentLabel('pose.hug', 'zh-CN')).toBe('张臂');
    expect(motionContentLabel('behavior.work-focus', 'zh-CN')).toBe('伏案工作');
  });

  it('英文界面显示英文名', () => {
    expect(motionContentLabel('pose.hug', 'en-US')).toBe('Open arms');
    expect(motionContentLabel('behavior.work-focus', 'en-US')).toBe('Working at desk');
  });

  it('未知内容包 ID 回退为去前缀短名', () => {
    expect(fallbackMotionLabel('pose.custom-thing')).toBe('custom thing');
    expect(motionContentLabel('motion.unknown', 'zh-CN')).toBe('unknown');
  });
});
