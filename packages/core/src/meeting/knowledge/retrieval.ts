import {
  createKnowledgeRepository,
  createMeetingKnowledgeGrantRepo,
  createMeetingRepository,
  createMeetingToolCallRepo,
} from '@wbfm/database';
import { DEFAULT_AGENT_POLICY } from '@wbfm/shared/schemas';
import type { MeetingKnowledgeRef, MeetingRecord } from '@wbfm/shared/types';
import { auditCritical, evaluateAgentPolicy } from '../../governance';
import { createRetrievalService } from '../../retrieval/retrieval-service';
import { formatContextBlock } from '../../retrieval/context-formatter';
import type { MeetingKnowledgeContext, MeetingServiceDeps } from '../meeting-types';

export const MEETING_KNOWLEDGE_LIMITS = {
  timeoutMs: 8000, outputBytes: 12_000, topK: 4, maxRefs: 4,
} as const;

type KnowledgeRuntimeDeps = Pick<MeetingServiceDeps,
  'db' | 'audit' | 'permissions' | 'agentPolicy' | 'retrieveKnowledge'>;
class MeetingKnowledgeStaleError extends Error {}
class MeetingKnowledgePolicyDeniedError extends Error {}

interface RetrievalDeps {
  deps: KnowledgeRuntimeDeps;
  getMeeting: (id: string) => MeetingRecord | null;
  /** 测试注入；生产使用现有混合检索服务。 */
  retrieveChunks?: ReturnType<typeof createRetrievalService>['retrieve'];
}

function withRetrievalTimeout<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: (() => void) | undefined;
  const timeout = new Promise<T>((_, reject) => {
    onAbort = () => reject(new Error('meeting knowledge timeout'));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  });
}

function denyAudit(deps: KnowledgeRuntimeDeps, meetingId: string, speakerId: string,
  turnId: string, revision: number, version: number, callId: string | undefined,
  reason: string): void {
  auditCritical(deps.audit, {
    kind: 'meeting_tool_denied', actor: 'agent', tool: 'knowledge_search',
    decision: 'deny', reasonCode: reason, conversationId: meetingId,
    outcome: `speaker:${speakerId};turn:${turnId};revision:${revision};grant:${version};call:${callId ?? '-'}`,
  });
}

/** 生产会议知识上下文：身份、成员、版本和库均由服务端重新读取。 */
export function createMeetingKnowledgeContext(
  { deps, getMeeting, retrieveChunks }: RetrievalDeps,
  params: { meetingId: string; speakerId: string; memberIds: string[]; turnId: string; revision: number;
    remainingCalls: () => number; consumeCall: () => boolean; isTurnCurrent?: () => boolean },
): MeetingKnowledgeContext | null {
  const grants = createMeetingKnowledgeGrantRepo(deps.db);
  const knowledgeBases = createKnowledgeRepository(deps.db);
  const meetings = createMeetingRepository(deps.db);
  const calls = createMeetingToolCallRepo(deps.db);
  const retrieval = retrieveChunks ?? deps.retrieveKnowledge;
  const currentGrant = grants.get(params.meetingId);
  if (!retrieval || !currentGrant.enabled || !currentGrant.knowledgeBaseId
    || params.remainingCalls() <= 0) return null;

  const members = () => meetings.findById(params.meetingId)?.memberIds ?? [];
  const meetingCurrent = () => {
    const meeting = getMeeting(params.meetingId);
    if (!meeting || meeting.status !== 'active') return false;
    return members().includes(params.speakerId);
  };
  const policyDecision = (): 'allow' | 'deny' | 'ask' => {
    try {
      const policy = deps.agentPolicy?.() ?? DEFAULT_AGENT_POLICY;
      const decision = evaluateAgentPolicy({ policy, toolName: 'knowledge_search',
        permission: 'read', mode: policy.defaultMode });
      const explicitDeny = deps.permissions?.getPermission('knowledge_search', 'all')?.action === 'deny'
        || deps.permissions?.getPermission('knowledge_search', `assistant:${params.speakerId}`)?.action === 'deny';
      return explicitDeny || decision.decision === 'deny' ? 'deny' : decision.decision === 'ask' ? 'ask' : 'allow';
    } catch { return 'deny'; }
  };
  const canRetrieve = () => {
    if (params.isTurnCurrent && !params.isTurnCurrent()) return false;
    const grant = grants.get(params.meetingId);
    return meetingCurrent() && grant.enabled === true && Boolean(grant.knowledgeBaseId)
      && grant.grantVersion === currentGrant.grantVersion
      && grant.knowledgeBaseId === currentGrant.knowledgeBaseId
      && Boolean(grant.knowledgeBaseId && knowledgeBases.findById(grant.knowledgeBaseId));
  };
  const isCurrent = canRetrieve;

  return {
    grantVersion: currentGrant.grantVersion,
    remainingCalls: params.remainingCalls,
    consumeCall: params.consumeCall,
    isCurrent,
    isAllowed: () => policyDecision() === 'allow',
    async retrieve(input, signal) {
      const version = grants.get(params.meetingId).grantVersion;
      const baseAudit = { meetingId: params.meetingId, speakerId: params.speakerId,
        turnId: params.turnId, revision: params.revision, callId: input.callId,
        grantVersion: version } as const;
      const policy = policyDecision();
      if (!canRetrieve() || policy !== 'allow') {
        const reason = !canRetrieve() ? 'MEETING_KNOWLEDGE_STALE'
          : policy === 'ask' ? 'MEETING_KNOWLEDGE_ASK_UNSUPPORTED' : 'MEETING_TOOL_DENY';
        denyAudit(deps, params.meetingId, params.speakerId, params.turnId, params.revision,
          version, input.callId, reason);
        calls.record({ ...baseAudit, status: 'denied', reasonCode: reason });
        throw new Error('meeting knowledge unavailable');
      }
      if (!auditCritical(deps.audit, { kind: 'run_started', actor: 'agent',
        tool: 'knowledge_search', decision: 'allow', reasonCode: 'MEETING_TOOL_CALL',
        conversationId: params.meetingId,
        outcome: `speaker:${params.speakerId};turn:${params.turnId};grant:${version};call:${input.callId ?? '-'}` })) {
        calls.record({ ...baseAudit, status: 'denied', reasonCode: 'AUDIT_UNAVAILABLE' });
        throw new Error('meeting knowledge audit unavailable');
      }
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) controller.abort();
      const timer = setTimeout(() => controller.abort(), MEETING_KNOWLEDGE_LIMITS.timeoutMs);
      try {
        const grant = grants.get(params.meetingId);
        const chunks = await withRetrievalTimeout(retrieval({
          knowledgeBaseId: grant.knowledgeBaseId!, query: input.query,
          topK: Math.min(input.topK ?? MEETING_KNOWLEDGE_LIMITS.topK, MEETING_KNOWLEDGE_LIMITS.topK),
          signal: controller.signal,
        }, { maxChunks: MEETING_KNOWLEDGE_LIMITS.topK }), controller.signal);
        const policyAfter = policyDecision();
        if (policyAfter !== 'allow') {
          denyAudit(deps, params.meetingId, params.speakerId, params.turnId, params.revision,
            version, input.callId, 'MEETING_TOOL_DENY');
        }
        if (!canRetrieve() || signal?.aborted) {
          throw new MeetingKnowledgeStaleError('meeting knowledge stale');
        }
        if (policyAfter !== 'allow') {
          throw new MeetingKnowledgePolicyDeniedError('meeting knowledge denied');
        }
        const selected = chunks.slice(0, MEETING_KNOWLEDGE_LIMITS.maxRefs);
        let output = formatContextBlock(selected);
        let bytes = Buffer.byteLength(output, 'utf8');
        let truncated = chunks.length > selected.length;
        if (bytes > MEETING_KNOWLEDGE_LIMITS.outputBytes) {
          const notice = '\n\n（结果已截断，请缩小查询范围）';
          const bodyBudget = MEETING_KNOWLEDGE_LIMITS.outputBytes - Buffer.byteLength(notice, 'utf8');
          const clipped = Buffer.from(output).subarray(0, bodyBudget).toString('utf8');
          output = clipped + notice;
          bytes = Buffer.byteLength(output, 'utf8');
          truncated = true;
        }
        const refs: MeetingKnowledgeRef[] = selected.map((chunk) => ({
          kind: 'knowledge', documentId: chunk.documentId, documentName: chunk.documentName,
          pageNo: chunk.pageNo ?? null, sectionPath: chunk.sectionPath?.slice(0, 8),
          grantVersion: version, turnId: params.turnId,
        }));
        calls.record({ ...baseAudit, status: selected.length ? 'success' : 'empty',
          resultCount: selected.length, outputBytes: bytes });
        return { output, refs, count: refs.length, truncated, outputBytes: bytes };
      } catch (error) {
        if (error instanceof MeetingKnowledgeStaleError || !canRetrieve() || signal?.aborted) {
          calls.record({ ...baseAudit, status: 'cancelled', reasonCode: 'STALE_OR_STOPPED' });
          throw error;
        }
        if (error instanceof MeetingKnowledgePolicyDeniedError) {
          calls.record({ ...baseAudit, status: 'denied', reasonCode: 'MEETING_TOOL_DENY' });
          throw error;
        }
        const timedOut = controller.signal.aborted;
        calls.record({ ...baseAudit, status: timedOut ? 'timeout' : 'failed',
          reasonCode: timedOut ? 'TIMEOUT' : 'RETRIEVAL_FAILED' });
        throw error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}
