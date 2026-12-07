import { describe, expect, it } from 'vitest';
import type { RecalledMemory } from '../../memory/memory-service-types';
import { buildMeetingMemoryProjection, buildMeetingMemoryQuery } from './meeting-memory-context';

function memory(id: string, content: string, kind: RecalledMemory['kind'] = 'fact'): RecalledMemory {
  return {
    id, content, kind, importance: 0.8, score: 0.8, reason: 'hybrid',
    sourceConversationId: null, sourceMessageId: null, recallCount: 0,
    status: 'active', lastAccessedAt: null, scope: 'assistant', assistantId: 'a',
    source: 'extract', pinned: false, confidence: 0.9, subjectKey: null,
    version: 1, supersededBy: null, validFrom: null, validTo: null, ttlAt: null,
    lastConfirmedAt: null, verificationStatus: 'unverified', evidence: null, verifiedAt: null,
    createdAt: 't', updatedAt: 't',
  };
}

describe('会议记忆上下文', () => {
  it('按四层组织、跨层去重并保留防串角说明', () => {
    const projection = buildMeetingMemoryProjection({
      personal: [memory('p1', 'A的私有偏好')],
      recentMeetings: [memory('s1', '上次会议摘要', 'event')],
      relationships: [memory('r1', '共同完成过发布', 'relationship'), memory('s1', '重复摘要', 'event')],
      decisions: [memory('d1', '周五发布')],
    });
    expect(projection.layers.map((layer) => layer.key)).toEqual([
      'personal', 'recentMeetings', 'relationships', 'decisions',
    ]);
    expect(projection.memories.map((item) => item.id)).toEqual(['p1', 's1', 'r1', 'd1']);
    expect(projection.block).toContain('不得声称自己参加过未授权会议');
    expect(projection.block).toContain('A的私有偏好');
    expect(projection.block).toContain('上次会议摘要');
    expect(projection.block?.match(/上次会议摘要/g)).toHaveLength(1);
  });

  it('空记忆不生成区块；查询有长度上限且包含当前议题和最近转录', () => {
    expect(buildMeetingMemoryProjection({
      personal: [], recentMeetings: [], relationships: [], decisions: [],
    }).block).toBeNull();
    const query = buildMeetingMemoryQuery({
      topic: '发布', userAnchor: '继续', recentTranscript: Array.from({ length: 10 }, (_, i) => `m${i}`),
    });
    expect(query).toContain('发布');
    expect(query).toContain('m9');
    expect(query).not.toContain('m4');
    expect(query.length).toBeLessThanOrEqual(800);
  });
});
