import { describe, expect, it } from 'vitest';
import {
  normalizeMeetingStoryRefs,
  parseMeetingStoryRefsJson,
  serializeMeetingStoryRefs,
} from './story-refs';
import { meetingStoryRecallInputSchema } from '../meeting';

describe('会议故事来源契约', () => {
  it('只保留白名单字段并按 kind+id 去重', () => {
    const refs = normalizeMeetingStoryRefs([
      { kind: 'review', id: 'r1', weekKey: '2026-12-07', content: '禁止正文' },
      { kind: 'review', id: 'r1', weekKey: '2026-12-07' },
      { kind: 'event', id: 'e1', occurredAt: 't', sourceType: 'decision' },
    ]);
    expect(refs).toEqual([
      { kind: 'review', id: 'r1', weekKey: '2026-12-07' },
      { kind: 'event', id: 'e1', occurredAt: 't', sourceType: 'decision' },
    ]);
  });

  it('坏 JSON、超量条目和超长 JSON 均安全降级为空', () => {
    expect(parseMeetingStoryRefsJson('{bad')).toEqual([]);
    expect(parseMeetingStoryRefsJson(JSON.stringify(Array.from({ length: 9 }, (_, i) => ({
      kind: 'event', id: `e${i}`,
    }))))).toEqual([]);
    expect(parseMeetingStoryRefsJson(`[${' '.repeat(9000)}]`)).toEqual([]);
    expect(serializeMeetingStoryRefs([{ kind: 'event', id: 'e1' }])).toBe(
      '[{"kind":"event","id":"e1"}]',
    );
  });

  it('坏引用诊断只给原因和长度，不回传原文', () => {
    const issues: Array<{ reason: string; rawLength: number }> = [];
    parseMeetingStoryRefsJson('{bad', (issue) => issues.push(issue));
    parseMeetingStoryRefsJson(JSON.stringify([{ kind: 'event' }]), (issue) => issues.push(issue));
    parseMeetingStoryRefsJson(`[${' '.repeat(9000)}]`, (issue) => issues.push(issue));
    expect(issues.map((issue) => issue.reason)).toEqual([
      'invalid-json', 'invalid-shape', 'too-long',
    ]);
    expect(JSON.stringify(issues)).not.toContain('bad');
  });

  it('会议查询默认 4、最大 6，并拒绝身份字段', () => {
    expect(meetingStoryRecallInputSchema.parse({}).limit).toBe(4);
    expect(meetingStoryRecallInputSchema.safeParse({ limit: 7 }).success).toBe(false);
    expect(meetingStoryRecallInputSchema.safeParse({ weekKey: '2026-12-09' }).success).toBe(false);
    expect(meetingStoryRecallInputSchema.safeParse({ assistantId: 'a' }).success).toBe(false);
  });
});
