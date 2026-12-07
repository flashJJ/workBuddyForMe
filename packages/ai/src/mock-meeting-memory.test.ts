import { describe, expect, it } from 'vitest';
import { mockMeetingMemoryCandidates, MOCK_MEETING_MEMORY_TOKEN } from './mock-meeting-memory';

describe('mock 会议记忆候选', () => {
  it('从真实转录取首条消息证据，不响应普通会议发言', () => {
    const messages = [
      { role: 'system' as const, content: '你是会议记忆整理助手，只输出 JSON' },
      { role: 'user' as const, content: '#2 id=msg-a2 阿策: 周五发布' },
    ];
    const reply = mockMeetingMemoryCandidates(messages);
    expect(reply).not.toBeNull();
    const draft = JSON.parse(reply!.content)[0];
    expect(draft).toMatchObject({
      content: `会议决定周五发布 ${MOCK_MEETING_MEMORY_TOKEN}`,
      evidence: [{ type: 'meeting_message', refId: 'msg-a2', seq: 2 }],
    });
    expect(mockMeetingMemoryCandidates([
      { role: 'system', content: '多助手会议' },
      { role: 'user', content: '请发言' },
    ])).toBeNull();
  });
});
