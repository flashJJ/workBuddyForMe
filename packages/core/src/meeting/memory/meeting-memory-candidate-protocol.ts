import type {
  MeetingMemoryEventType,
  MemoryEvidence,
  MemoryKind,
} from '@wbfm/shared/types';
import type { MeetingMessageRecord, MeetingRecord } from '@wbfm/shared/types';

export interface DraftMeetingMemoryCandidate {
  sourceEventKey: string;
  eventType: MeetingMemoryEventType;
  kind: Extract<MemoryKind, 'fact' | 'preference' | 'event' | 'relationship'>;
  content: string;
  importance: number;
  confidence: number;
  subjectKey?: string | null;
  evidence: MemoryEvidence[];
}

export const MEETING_MEMORY_DEFAULT_CONFIDENCE = 0.7;

export function buildMeetingCandidateSystemPrompt(): string {
  return [
    '你是会议记忆整理助手。只输出 JSON 数组，不要 Markdown 代码围栏或解释。',
    '每项结构：{"sourceEventKey":"稳定短键","eventType":"summary|decision|commitment|relationship|preference","kind":"event|fact|relationship|preference","content":"可长期保留的简洁事实","importance":0..1,"confidence":0..1,"subjectKey":null,"evidence":[{"type":"meeting_message","refId":"消息id","seq":2}]}',
    '规则：',
    '1. 只依据提供的会议转录、结论和行动项；不得补充未出现的事实、承诺、关系或偏好。',
    '2. 寒暄、重复、未决猜测和短暂讨论不要生成候选；没有值得保留的内容返回 []。',
    '3. summary 对应会议摘要；decision 对应明确决策；commitment 对应承诺/行动项；relationship 只对应与用户或参会成员真实发生的共同经历，不得推断私人关系；preference 只对应稳定偏好。',
    '4. kind 映射：summary/decision/commitment→event 或 fact，relationship→relationship，preference→preference；不得输出 rule/constraint。',
    '5. 每条最多 500 字；sourceEventKey 在同一会议内稳定且唯一，例如 decision:1、commitment:action-2。',
    '6. evidence 必须引用本会议真实消息 id/seq；若依据结论，使用 {"type":"meeting_conclusion","refId":"本会议id"}；若依据行动项，使用 meeting_action_item 与真实行动项 id。不得伪造来源。',
  ].join('\n');
}

export function buildMeetingCandidateUserPrompt(input: {
  meeting: MeetingRecord;
  transcript: MeetingMessageRecord[];
  conclusion: { summary: string; decisions: string[]; openQuestions: string[] } | null;
  actionItems: Array<{ id: string; content: string; ownerLabel: string; status: string }>;
}): string {
  const lines = input.transcript
    .map((message) => `#${message.seq} id=${message.id} ${message.speakerName}: ${message.content}`)
    .join('\n');
  const conclusion = input.conclusion
    ? JSON.stringify({
        summary: input.conclusion.summary,
        decisions: input.conclusion.decisions,
        openQuestions: input.conclusion.openQuestions,
      })
    : 'null';
  const actions = JSON.stringify(input.actionItems);
  return [
    `会议：${input.meeting.topic}`,
    `转录：\n${lines}`,
    `已有结论：${conclusion}`,
    `行动项：${actions}`,
    '只输出符合约定结构的 JSON 数组。',
  ].join('\n\n');
}

export function parseMeetingCandidates(raw: string): DraftMeetingMemoryCandidate[] {
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end <= start) throw new Error('会议记忆候选结果中未找到 JSON 数组');
  const parsed = JSON.parse(raw.slice(start, end + 1)) as unknown;
  if (!Array.isArray(parsed)) throw new Error('会议记忆候选必须是数组');
  return parsed as DraftMeetingMemoryCandidate[];
}

export function sourceEventIdFor(meetingId: string, sourceEventKey: string): string {
  return `meeting:${meetingId}:${sourceEventKey}`;
}
