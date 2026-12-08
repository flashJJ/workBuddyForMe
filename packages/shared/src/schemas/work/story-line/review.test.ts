import { describe, expect, it } from 'vitest';
import {
  storyReviewGenerateSchema,
  storyReviewUpdateSchema,
  storyRecallInputSchema,
} from './review';

describe('故事回顾契约', () => {
  it('周键、编辑版本和回忆数量边界', () => {
    expect(storyReviewGenerateSchema.parse({ weekKey: '2026-12-07' }).weekKey).toBe('2026-12-07');
    expect(storyReviewGenerateSchema.safeParse({ weekKey: '2026-12-8' }).success).toBe(false);
    expect(storyReviewUpdateSchema.safeParse({ title: '新标题' }).success).toBe(false);
    expect(storyReviewUpdateSchema.safeParse({ content: '新正文', expectedVersion: 2 }).success).toBe(true);
    expect(storyRecallInputSchema.parse({}).limit).toBe(6);
    expect(storyRecallInputSchema.safeParse({ limit: 51 }).success).toBe(false);
  });

  it('拒绝空修改、空正文、超长内容和模型传入助手字段', () => {
    expect(storyReviewUpdateSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(storyReviewUpdateSchema.safeParse({ content: '   ', expectedVersion: 1 }).success).toBe(false);
    expect(storyReviewUpdateSchema.safeParse({ content: 'x'.repeat(12001),
      expectedVersion: 1 }).success).toBe(false);
    expect(storyRecallInputSchema.safeParse({ assistantId: 'other' }).success).toBe(false);
  });
});
