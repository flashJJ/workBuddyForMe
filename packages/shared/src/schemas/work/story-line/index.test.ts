import { describe, expect, it } from 'vitest';
import {
  storyEventQuerySchema,
  storyThreadCreateSchema,
  storyThreadUpdateSchema,
} from './index';

describe('story-line schemas', () => {
  it('查询默认 30 条且只接受合法来源、状态和 1–50 的 limit', () => {
    expect(storyEventQuerySchema.parse({})).toMatchObject({ limit: 30 });
    expect(storyEventQuerySchema.parse({ sourceType: 'meeting', status: 'active', limit: 50 }).limit).toBe(50);
    expect(storyEventQuerySchema.safeParse({ sourceType: 'private_chat' }).success).toBe(false);
    expect(storyEventQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
    expect(storyEventQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
    expect(storyEventQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
  });

  it('线索创建/更新校验标题、标签数量与非空 patch', () => {
    expect(storyThreadCreateSchema.parse({ title: ' 新线索 ' })).toMatchObject({
      title: '新线索', theme: '', tags: [],
    });
    expect(storyThreadCreateSchema.safeParse({ title: '' }).success).toBe(false);
    expect(storyThreadCreateSchema.safeParse({
      title: '线索', tags: Array.from({ length: 13 }, (_, i) => `t${i}`),
    }).success).toBe(false);
    expect(storyThreadUpdateSchema.safeParse({}).success).toBe(false);
    expect(storyThreadUpdateSchema.parse({ status: 'closed' }).status).toBe('closed');
  });
});
