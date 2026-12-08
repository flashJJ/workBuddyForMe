import type { ChatMessage } from '../types';

/**
 * v6.20：WBFM_MOCK_AI 下的会议记忆候选确定性回放（仅 eval/e2e）。
 * 从真实用户提示中取第一条会议消息作为证据，不访问数据库，也不伪造消息 id。
 */
const SYSTEM_MARKER = '会议记忆整理助手';
const MESSAGE_PATTERN = /^#(\d+) id=(\S+)\s/m;
export const MOCK_MEETING_MEMORY_TOKEN = 'E2E_MEETING_MEMORY_TOKEN_731';

function asText(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  }
  return '';
}

export function mockMeetingMemoryCandidates(
  messages: ChatMessage[],
): { content: string } | null {
  const system = messages.find((message) => message.role === 'system');
  if (!system || !asText(system.content).includes(SYSTEM_MARKER)) return null;
  const prompt = messages.map((message) => asText(message.content)).join('\n');
  const evidence = MESSAGE_PATTERN.exec(prompt);
  if (!evidence) return { content: '[]' };
  const [, seq, refId] = evidence;
  return {
    content: JSON.stringify([{
      sourceEventKey: 'decision:e2e-release',
      eventType: 'decision',
      kind: 'fact',
      content: `会议决定周五发布 ${MOCK_MEETING_MEMORY_TOKEN}`,
      importance: 0.9,
      confidence: 0.95,
      subjectKey: 'e2e:release',
      evidence: [{ type: 'meeting_message', refId, seq: Number(seq) }],
    }]),
  };
}
