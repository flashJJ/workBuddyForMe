import type { MemoryRepository, MeetingMemorySourceRepo } from '@wbfm/database';
import type { Memory } from '@wbfm/shared/types';
import type { MemoryService, RecalledMemory } from '../../memory/memory-service';
import {
  buildMeetingMemoryProjection,
  buildMeetingMemoryQuery,
  MEETING_MEMORY_LIMITS,
} from './meeting-memory-context';
import type {
  MeetingMemoryReader,
  MeetingMemoryReaderParams,
} from './meeting-memory-types';

interface RecallSnapshot extends RecalledMemory {
  eventTypes: string[];
}

function withScore(memory: Memory, eventTypes: string[]): RecallSnapshot {
  return {
    ...memory,
    eventTypes,
    score: memory.pinned ? 1 : 0.5,
    reason: memory.pinned ? 'pinned' : 'keyword',
  };
}

export function createMeetingMemoryReader(deps: {
  memory: MemoryService;
  repo: MemoryRepository;
  sources: MeetingMemorySourceRepo;
  now?: () => Date;
}): MeetingMemoryReader {
  async function recall(params: MeetingMemoryReaderParams, enabledMemberIds: string[]) {
    const query = buildMeetingMemoryQuery(params);
    const memories = await deps.memory.recall({
      query,
      scene: 'meeting',
      assistantId: params.speakerId,
      meetingMemberIds: enabledMemberIds,
      budget: { maxItems: 8, maxTokens: 1600 },
      signal: params.signal,
    });
    return memories as RecallSnapshot[];
  }

  function listMeetingMemories(
    params: MeetingMemoryReaderParams,
    enabledMemberIds: string[],
  ): RecallSnapshot[] {
    const enabled = new Set(enabledMemberIds);
    if (enabled.size === 0) return [];
    const rows = deps.repo.list({
      status: 'active',
      scope: { assistantId: params.speakerId, meetingMemberIds: [...enabled] },
      limit: 100,
    });
    return rows
      .filter((memory) => memory.scope === 'meeting')
      .map((memory) => {
        const sources = deps.sources.listByMemory(memory.id);
        return withScore(memory, [...new Set(sources.map((source) => source.eventType))]);
      });
  }

  return {
    async read(params) {
      // 生产装配在调用前按会议开关与各助手 memoryEnabled 计算；此 reader 只信任该显式集合。
      const enabledMemberIds = params.memberIds;
      if (!enabledMemberIds.includes(params.speakerId) || enabledMemberIds.length === 0) {
        return { block: null, memories: [], layers: [], degraded: false };
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('meeting memory timeout')), MEETING_MEMORY_LIMITS.timeoutMs);
      });
      try {
        const recalled = await Promise.race([recall(params, enabledMemberIds), timeout]);
        const recalledWithTypes = recalled.map((memory) => memory.scope === 'meeting'
          ? {
              ...memory,
              eventTypes: [...new Set(deps.sources.listByMemory(memory.id)
                .map((source) => source.eventType))] as RecallSnapshot['eventTypes'],
            }
          : { ...memory, eventTypes: [] });
        const meetingRows = listMeetingMemories(params, enabledMemberIds);
        const all = [...recalledWithTypes];
        const seen = new Set(all.map((memory) => memory.id));
        for (const row of meetingRows) {
          if (!seen.has(row.id)) all.push(row);
        }
        const personal = all.filter((memory) => memory.scope !== 'meeting');
        const meeting = all.filter((memory) => memory.scope === 'meeting') as RecallSnapshot[];
        const currentMeeting = meeting.filter((memory) =>
          deps.sources.listByMemory(memory.id).some((source) => source.meetingId === params.meetingId),
        );
        const otherMeetings = meeting.filter((memory) => !currentMeeting.includes(memory));
        return buildMeetingMemoryProjection({
          personal,
          recentMeetings: otherMeetings.filter((memory) => memory.eventTypes.includes('summary')),
          relationships: all.filter((memory) => memory.kind === 'relationship'),
          decisions: otherMeetings.filter((memory) =>
            memory.eventTypes.some((type) => ['decision', 'commitment', 'preference'].includes(type)),
          ),
        });
      } catch {
        return { block: null, memories: [], layers: [], degraded: true };
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}
