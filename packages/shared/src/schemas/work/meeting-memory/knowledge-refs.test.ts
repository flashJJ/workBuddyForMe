import { describe, expect, it } from 'vitest';
import {
  meetingKnowledgeGrantUpdateSchema,
  meetingKnowledgeRefsSchema,
  normalizeMeetingKnowledgeRefs,
  parseMeetingKnowledgeRefsJson,
  serializeMeetingKnowledgeRefs,
} from './knowledge-refs';
import { meetingCreateSchema } from '../meeting';

const ref = {
  kind: 'knowledge' as const, documentId: 'doc1', documentName: '制度.pdf',
  pageNo: 2, sectionPath: ['第一章'], grantVersion: 1, turnId: 'turn1',
};

describe('meeting knowledge contracts', () => {
  it('只接受最小来源字段，未知正文/query 字段被拒绝并降级为空', () => {
    expect(normalizeMeetingKnowledgeRefs([ref])).toHaveLength(1);
    expect(normalizeMeetingKnowledgeRefs([{ ...ref, content: 'secret' }])).toEqual([]);
    expect(parseMeetingKnowledgeRefsJson(JSON.stringify([{ ...ref, query: 'private' }]))).toEqual([]);
    expect(meetingKnowledgeRefsSchema.safeParse([ref, ref]).success).toBe(true);
  });

  it('来源最多 4 条，序列化不保留重复定位，超长 JSON 清空', () => {
    const refs = Array.from({ length: 5 }, (_, i) => ({ ...ref, documentId: `d${i}` }));
    expect(normalizeMeetingKnowledgeRefs(refs)).toEqual([]);
    expect(serializeMeetingKnowledgeRefs([ref, ref])).toBe(JSON.stringify([ref]));
    expect(parseMeetingKnowledgeRefsJson(`[${' '.repeat(9000)}]`)).toEqual([]);
  });

  it('超长章节/文档名只截断自身，不拖垮整组来源', () => {
    const longName = `文档-${'名'.repeat(300)}.md`;
    const refs = normalizeMeetingKnowledgeRefs([
      { ...ref, documentName: longName, sectionPath: Array.from({ length: 10 }, (_, i) => `章${i}-${'长'.repeat(180)}`) },
      { ...ref, documentId: 'doc2', sectionPath: ['正常章节'] },
    ]);
    expect(refs).toHaveLength(2);
    expect(refs[0]?.documentName).toHaveLength(240);
    expect(refs[0]?.sectionPath).toHaveLength(8);
    expect(refs[0]?.sectionPath?.[0]).toHaveLength(160);
    expect(refs[1]?.sectionPath).toEqual(['正常章节']);
    const serialized = serializeMeetingKnowledgeRefs([
      { ...ref, sectionPath: ['长'.repeat(180)] },
    ]);
    expect(parseMeetingKnowledgeRefsJson(serialized)).toHaveLength(1);
  });

  it('创建会议缺省关闭；启用必须有库和明确确认', () => {
    const base = { topic: '议题', memberIds: ['a', 'b'] };
    expect(meetingCreateSchema.parse(base).knowledgeEnabled).toBeUndefined();
    expect(meetingCreateSchema.safeParse({ ...base, knowledgeEnabled: true, knowledgeBaseId: 'kb1' }).success).toBe(false);
    expect(meetingCreateSchema.safeParse({ ...base, knowledgeEnabled: true, knowledgeConfirmed: true }).success).toBe(false);
    expect(meetingCreateSchema.safeParse({
      ...base, knowledgeEnabled: true, knowledgeBaseId: 'kb1', knowledgeConfirmed: true,
    }).success).toBe(true);
  });

  it('授权更新使用 strict 与非负版本，启用不能清空库', () => {
    expect(meetingKnowledgeGrantUpdateSchema.safeParse({
      enabled: true, knowledgeBaseId: 'kb1', expectedVersion: 0,
    }).success).toBe(true);
    expect(meetingKnowledgeGrantUpdateSchema.safeParse({
      enabled: true, expectedVersion: 0,
    }).success).toBe(false);
    expect(meetingKnowledgeGrantUpdateSchema.safeParse({
      enabled: false, knowledgeBaseId: 'kb1', expectedVersion: 0, meetingId: 'other',
    }).success).toBe(false);
  });
});
