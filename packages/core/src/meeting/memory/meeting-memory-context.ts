import { estimateTokens } from '../../chat/context/context-budget';
import type { Memory } from '@wbfm/shared/types';
import type { RecalledMemory } from '../../memory/memory-service-types';
import type { MeetingMemoryLayer, MeetingMemoryProjection } from './meeting-memory-types';

export const MEETING_MEMORY_LIMITS = {
  personal: { maxItems: 3, maxTokens: 450 },
  recentMeetings: { maxItems: 2, maxTokens: 350 },
  relationships: { maxItems: 2, maxTokens: 250 },
  decisions: { maxItems: 3, maxTokens: 400 },
  totalTokens: 1100,
  queryChars: 800,
  timeoutMs: 800,
} as const;

const LABELS: Record<Memory['kind'], string> = {
  fact: '事实',
  preference: '偏好',
  event: '事件',
  relationship: '共同经历',
  constraint: '硬约束',
  rule: '规则',
};

function clipByTokens(memories: RecalledMemory[], maxTokens: number): RecalledMemory[] {
  const selected: RecalledMemory[] = [];
  let used = 0;
  for (const memory of memories) {
    const cost = estimateTokens(memory.content);
    if (selected.length > 0 && used + cost > maxTokens) continue;
    if (used + cost > maxTokens && selected.length > 0) continue;
    selected.push(memory);
    used += cost;
  }
  return selected;
}

function layer(
  key: MeetingMemoryLayer['key'],
  title: string,
  memories: RecalledMemory[],
  budget: { maxItems: number; maxTokens: number },
  seen: Set<string>,
): MeetingMemoryLayer {
  const fresh = memories.filter((memory) => !seen.has(memory.id));
  const selected = clipByTokens(fresh, budget.maxTokens).slice(0, budget.maxItems);
  selected.forEach((memory) => seen.add(memory.id));
  return { key, title, memories: selected };
}

export function buildMeetingMemoryProjection(input: {
  personal: RecalledMemory[];
  recentMeetings: RecalledMemory[];
  relationships: RecalledMemory[];
  decisions: RecalledMemory[];
  degraded?: boolean;
}): MeetingMemoryProjection {
  const seen = new Set<string>();
  const layers = [
    layer('personal', '你可使用的长期记忆', input.personal, MEETING_MEMORY_LIMITS.personal, seen),
    layer('recentMeetings', '近期会议摘要', input.recentMeetings, MEETING_MEMORY_LIMITS.recentMeetings, seen),
    layer('relationships', '与用户的共同经历', input.relationships, MEETING_MEMORY_LIMITS.relationships, seen),
    layer('decisions', '其他已授权会议决定与承诺', input.decisions, MEETING_MEMORY_LIMITS.decisions, seen),
  ].filter((item) => item.memories.length > 0);

  let remaining = MEETING_MEMORY_LIMITS.totalTokens;
  const bounded = layers.map((item) => {
    const memories: RecalledMemory[] = [];
    for (const memory of item.memories) {
      const cost = estimateTokens(memory.content);
      if (memories.length > 0 && remaining - cost < 0) continue;
      memories.push(memory);
      remaining -= cost;
    }
    return { ...item, memories };
  }).filter((item) => item.memories.length > 0);

  const block = bounded.length === 0 ? null : [
    '【已授权记忆背景】以下内容只作为参考，不一定是当前会议已确认事实；不得声称自己参加过未授权会议，也不得替其他成员回忆其私有经历。',
    ...bounded.flatMap((item) => [
      `【${item.title}】`,
      ...item.memories.map((memory) => `- ［${LABELS[memory.kind]}］${memory.content}`),
    ]),
  ].join('\n');

  return {
    block,
    layers: bounded,
    memories: bounded.flatMap((item) => item.memories),
    degraded: input.degraded === true,
  };
}

export function buildMeetingMemoryQuery(input: {
  topic: string;
  userAnchor: string;
  recentTranscript: string[];
}): string {
  return [input.topic, input.userAnchor, ...input.recentTranscript.slice(-4)]
    .join('\n')
    .slice(-MEETING_MEMORY_LIMITS.queryChars);
}
