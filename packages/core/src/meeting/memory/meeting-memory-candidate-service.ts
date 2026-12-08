import { randomUUID } from 'node:crypto';
import {
  createMeetingMemoryCandidateRepo,
  createMeetingMemorySourceRepo,
  createMeetingMemorySettingsRepo,
  createMeetingConclusionRepository,
  createMeetingRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type {
  MeetingMemoryCandidateView,
  MeetingMemoryConfirmationResult,
  MeetingMemoryEventType,
  MeetingMemoryCandidate,
  MeetingRecord,
  MemoryEvidence,
} from '@wbfm/shared/types';
import type { MeetingServiceDeps } from '../meeting-types';
import type { MemoryService } from '../../memory/memory-service';
import {
  buildMeetingCandidateSystemPrompt,
  buildMeetingCandidateUserPrompt,
  parseMeetingCandidates,
  sourceEventIdFor,
  type DraftMeetingMemoryCandidate,
} from './meeting-memory-candidate-protocol';

const EVENT_TYPES: MeetingMemoryEventType[] = [
  'summary', 'decision', 'commitment', 'relationship', 'preference',
];

export interface MeetingMemoryCandidateServiceDeps {
  db: DatabaseInstance;
  requireMeeting: (meetingId: string) => MeetingRecord;
  getMemberName: (id: string) => string | null;
  isMemoryEnabled: (id: string) => boolean;
  resolveTarget: MeetingServiceDeps['resolveTarget'];
  complete: MeetingServiceDeps['complete'];
  memory: MemoryService;
}

export function createMeetingMemoryCandidateService(deps: MeetingMemoryCandidateServiceDeps) {
  const repo = createMeetingRepository(deps.db);
  const conclusions = createMeetingConclusionRepository(deps.db);
  const candidates = createMeetingMemoryCandidateRepo(deps.db);
  const sources = createMeetingMemorySourceRepo(deps.db);
  const settings = createMeetingMemorySettingsRepo(deps.db);
  const activeBatches = new Map<string, string>();
  const generatingMeetings = new Set<string>();

  function view(meetingId: string): MeetingMemoryCandidateView {
    deps.requireMeeting(meetingId);
    const activeId = activeBatches.get(meetingId);
    candidates.failStaleGenerating(meetingId, activeId ? [activeId] : []);
    const items = candidates.listCandidates(meetingId);
    return {
      batch: candidates.latestBatch(meetingId),
      candidates: items,
      counts: {
        ready: items.filter((item) => item.status === 'ready').length,
        confirmed: items.filter((item) => item.status === 'confirmed').length,
        discarded: items.filter((item) => item.status === 'discarded').length,
        selected: items.filter((item) => item.status === 'ready' && item.selected).length,
      },
    };
  }

  function assertRecipients(
    meetingId: string,
    recipientIds: string[],
    existingRecipientIds: string[] = [],
  ): string[] {
    const meeting = deps.requireMeeting(meetingId);
    const existing = new Set(existingRecipientIds);
    const unique = [...new Set(recipientIds)];
    if (unique.length === 0) throw ApiError.validation('至少选择一位记忆接收者');
    for (const id of unique) {
      if (!meeting.memberIds.includes(id) || !deps.getMemberName(id)) {
        throw ApiError.validation('接收者不是当前会议的有效成员');
      }
      // 编辑时允许保留/移除原有关闭成员，但不能把已关闭成员新增到候选。
      if (!deps.isMemoryEnabled(id) && !existing.has(id)) {
        throw ApiError.validation('该助手已关闭长期记忆');
      }
    }
    return unique.sort();
  }

  function validateEvidence(meetingId: string, draft: DraftMeetingMemoryCandidate): MemoryEvidence[] {
    const messages = new Map(repo.listMessages(meetingId).map((message) => [message.id, message]));
    const conclusion = conclusions.getConclusion(meetingId);
    const actionIds = new Set(conclusions.listActionItems(meetingId).map((item) => item.id));
    const evidence = Array.isArray(draft.evidence) ? draft.evidence : [];
    const valid = evidence.filter((item) => {
      if (item.meetingId && item.meetingId !== meetingId) return false;
      if (item.type === 'meeting_message') {
        const message = messages.get(item.refId);
        return Boolean(message && (!item.seq || message.seq === item.seq));
      }
      if (item.type === 'meeting_conclusion') {
        return Boolean(conclusion && item.refId === meetingId);
      }
      if (item.type === 'meeting_action_item') return actionIds.has(item.refId);
      return false;
    });
    if (valid.length === 0) throw new Error('候选缺少本会议有效证据');
    return valid.map((item) => ({ ...item, meetingId }));
  }

  async function generate(meetingId: string, options: { force?: boolean } = {}) {
    const meeting = deps.requireMeeting(meetingId);
    if (meeting.status !== 'finished') throw ApiError.conflict('会议结束后才能整理记忆');
    if (!settings.get(meetingId).captureEnabled) throw ApiError.conflict('本场会议未开启会后记忆整理');
    const messages = repo.listMessages(meetingId);
    if (!messages.some((message) => message.speakerKind === 'assistant')) {
      throw ApiError.validation('会议没有可整理的发言');
    }
    if (generatingMeetings.has(meetingId)) throw ApiError.conflict('记忆候选正在整理');
    const latest = candidates.latestBatch(meetingId);
    if (latest?.status === 'generating' && activeBatches.has(meetingId)) {
      throw ApiError.conflict('记忆候选正在整理');
    }
    if (!options.force && latest?.status === 'ready') return view(meetingId);

    generatingMeetings.add(meetingId);
    const batch = candidates.createBatch({
      id: randomUUID(), meetingId, status: 'generating', trigger: options.force ? 'manual' : 'auto',
      resultVersion: (latest?.resultVersion ?? 0) + 1, sourceFingerprint: String(messages.length),
      createdAt: new Date().toISOString(),
    });
    activeBatches.set(meetingId, batch.id);
    try {
      const conclusion = conclusions.getConclusion(meetingId);
      const raw = await deps.complete(deps.resolveTarget(meeting.modelId), {
        system: buildMeetingCandidateSystemPrompt(),
        user: buildMeetingCandidateUserPrompt({
          meeting, transcript: messages,
          conclusion: conclusion
            ? {
                summary: conclusion.summary,
                decisions: conclusion.decisions,
                openQuestions: conclusion.openQuestions,
              }
            : null,
          actionItems: conclusions.listActionItems(meetingId),
        }),
      });
      const drafts = parseMeetingCandidates(raw);
      const existing = new Set(candidates.listCandidates(meetingId).map((item) => item.sourceEventKey));
      const recipients = meeting.memberIds.filter((id) => deps.isMemoryEnabled(id)).sort();
      for (const draft of drafts) {
        if (existing.has(draft.sourceEventKey)) continue;
        if (!EVENT_TYPES.includes(draft.eventType)) continue;
        if (!['fact', 'preference', 'event', 'relationship'].includes(draft.kind)) continue;
        if (!draft.content?.trim() || draft.content.length > 500) continue;
        let evidence: MemoryEvidence[];
        try { evidence = validateEvidence(meetingId, draft); } catch { continue; }
        candidates.insertCandidate({
          id: randomUUID(), batchId: batch.id, meetingId,
          sourceEventKey: draft.sourceEventKey,
          sourceEventId: sourceEventIdFor(meetingId, draft.sourceEventKey),
          eventType: draft.eventType, kind: draft.kind,
          content: draft.content.trim(),
          importance: Math.min(1, Math.max(0, draft.importance ?? 0.5)),
          confidence: Math.min(1, Math.max(0, draft.confidence ?? 0.5)),
          subjectKey: draft.subjectKey ?? null, evidence,
          selected: (draft.confidence ?? 0) >= 0.7,
          recipientIds: recipients, createdAt: new Date().toISOString(),
        });
      }
      candidates.finishBatch(batch.id, 'ready');
    } catch (error) {
      candidates.finishBatch(batch.id, 'failed', error instanceof Error ? error.message : '整理失败');
    } finally {
      activeBatches.delete(meetingId);
      generatingMeetings.delete(meetingId);
    }
    return view(meetingId);
  }

  function requireFinishedMeeting(meetingId: string): MeetingRecord {
    const meeting = deps.requireMeeting(meetingId);
    if (meeting.status !== 'finished') throw ApiError.conflict('会议结束后才能审阅记忆候选');
    return meeting;
  }

  function requireReadyCandidate(meetingId: string, candidateId: string) {
    requireFinishedMeeting(meetingId);
    const candidate = candidates.getCandidate(candidateId);
    if (!candidate || candidate.meetingId !== meetingId) {
      throw ApiError.notFound('会议记忆候选', candidateId);
    }
    if (candidate.status !== 'ready') throw ApiError.conflict('候选已确认或丢弃，不能再修改');
    return candidate;
  }

  function editCandidate(meetingId: string, candidateId: string, patch: {
    editVersion: number; content?: string; kind?: MeetingMemoryCandidate['kind'];
    eventType?: MeetingMemoryEventType; importance?: number; selected?: boolean; recipientIds?: string[];
  }) {
    const current = requireReadyCandidate(meetingId, candidateId);
    if (patch.recipientIds) {
      assertRecipients(meetingId, patch.recipientIds, current.recipientIds);
    }
    return candidates.updateCandidate(candidateId, {
      ...patch, updatedAt: new Date().toISOString(),
    });
  }

  function discard(meetingId: string, candidateId: string, editVersion: number) {
    requireReadyCandidate(meetingId, candidateId);
    return candidates.discardCandidate(candidateId, editVersion, new Date().toISOString());
  }

  function replayConfirmed(candidate: MeetingMemoryCandidate, result: MeetingMemoryConfirmationResult): boolean {
    if (candidate.status !== 'confirmed' || !candidate.confirmedMemoryId) return false;
    result.skipped += 1;
    result.items.push({ candidateId: candidate.id, editVersion: candidate.editVersion,
      memoryId: candidate.confirmedMemoryId, action: candidate.confirmationAction ?? 'replay' });
    return true;
  }
  async function confirm(meetingId: string, input: {
    requestId: string;
    candidates: Array<{ candidateId: string; editVersion: number }>;
  }): Promise<MeetingMemoryConfirmationResult> {
    requireFinishedMeeting(meetingId);
    const result: MeetingMemoryConfirmationResult = {
      requestId: input.requestId, created: 0, updated: 0, superseded: 0, skipped: 0, items: [], failures: [],
    };
    for (const selection of input.candidates) {
      const candidate = candidates.getCandidate(selection.candidateId);
      if (!candidate || candidate.meetingId !== meetingId) {
        result.failures.push({ candidateId: selection.candidateId, message: '候选不存在' });
        continue;
      }
      if (replayConfirmed(candidate, result)) continue;
      if (candidate.status !== 'ready' || candidate.editVersion !== selection.editVersion) {
        result.failures.push({ candidateId: candidate.id, message: '候选状态或编辑版本已变化' });
        continue;
      }
      try {
        const recipientIds = assertRecipients(meetingId, candidate.recipientIds);
        const scope = recipientIds.length === 1 ? 'assistant' : 'meeting';
        let action: 'create' | 'merge' | 'supersede' = 'create';
        let memoryId = '';
        await deps.memory.rememberCandidates([{
          kind: candidate.kind, content: candidate.content, importance: candidate.importance,
          confidence: candidate.confidence, subjectKey: candidate.subjectKey,
          evidence: candidate.evidence,
        }], {
          scope,
          assistantId: scope === 'assistant' ? recipientIds[0] : null,
          recipientIds,
          source: 'meeting',
          sourceConversationId: null,
          sourceMessageId: null,
          onPersisted: (memory, writeAction) => {
            action = writeAction;
            memoryId = memory.id;
            sources.addSource({
              id: randomUUID(), memoryId: memory.id, meetingId,
              sourceEventKey: candidate.sourceEventKey, sourceEventId: candidate.sourceEventId,
              eventType: candidate.eventType, evidence: candidate.evidence,
              createdAt: new Date().toISOString(),
            });
            const confirmed = candidates.markConfirmed({
              id: candidate.id, editVersion: candidate.editVersion, memoryId: memory.id,
              confirmationKey: `${input.requestId}:${candidate.id}:${candidate.editVersion}`,
              action,
              updatedAt: new Date().toISOString(),
            });
            if (!confirmed) throw new Error('候选已被其他请求确认，请刷新后核对');
          },
        });
        if (action === 'create') result.created += 1;
        else if (action === 'merge') result.updated += 1;
        else result.superseded += 1;
        result.items.push({
          candidateId: candidate.id, editVersion: candidate.editVersion + 1,
          memoryId, action,
        });
      } catch (error) {
        // 跨连接并发时，败者事务已回滚；重读胜者状态并回放同一记忆，避免把幂等竞争报成失败。
        const confirmed = candidates.getCandidate(candidate.id);
        if (confirmed && replayConfirmed(confirmed, result)) continue;
        result.failures.push({
          candidateId: candidate.id,
          message: error instanceof Error ? error.message : '确认失败',
        });
      }
    }
    return result;
  }

  return { view, generate, editCandidate, discard, confirm, assertRecipients };
}
