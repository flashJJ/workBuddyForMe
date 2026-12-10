/**
 * v1.9 M3 会议服务（docs/plan/v1.9/03）：
 * - 新表新调度，与 v1.4 协作分账；成员是 2–4 个真实助手，模型会议共用；
 * - 「下一位」永远由服务端纯函数决定，不接受客户端自由 speaker id；
 * - 同一时刻单请求单 AbortController：提交新轮次 409，打断/结束即 abort；
 * - 执行不绑 SSE 生命周期：POST /turns 触发后异步跑，事件进会议总线，
 *   会场页/舞台都是只读观察者，断线/关窗不杀会议。
 */
import {
  createKnowledgeRepository,
  createMeetingConclusionRepository,
  createMeetingRepository,
  createMeetingTurnRuntimeRepository,
  type MeetingRepository,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { MeetingCreateInput, MeetingMode } from '@wbfm/shared/schemas';
import type { MeetingDetailView, MeetingRecord } from '@wbfm/shared/types';
import { createRunEventBus, type RunEventBus } from '../agents/runtime/run-event-bus';
import { submitMeetingTurn } from './turn/submit-meeting-turn';
import type { ActiveTurn } from './turn/meeting-active-turn';
import { recoverInterruptedMeetingTurns } from './turn/meeting-turn-recovery';
import { createMeetingConclusionService } from './meeting-conclusion-service';
import { createMeetingMemoryServiceExtension } from './memory/meeting-memory-service-extension';
import { createMeetingKnowledgeService } from './knowledge/grant-service';
import type { MeetingEvent, MeetingService, MeetingServiceDeps, SubmitTurnResult } from './meeting-types';

/** 会议事件总线缓冲：长连跨多轮，历史由落库回放，缓冲只兜订阅瞬间积压 */
const MEETING_BUS_MAX_BUFFER = 200;
const REQUEST_RETENTION_MS = 24 * 60 * 60 * 1000;

export function createMeetingService(deps: MeetingServiceDeps): MeetingService {
  const repo: MeetingRepository = createMeetingRepository(deps.db);
  const knowledgeBases = createKnowledgeRepository(deps.db);
  const runtime = createMeetingTurnRuntimeRepository(deps.db);
  const buses = new Map<string, RunEventBus<MeetingEvent>>();
  const active = new Map<string, ActiveTurn>();
  let turnRevision = runtime.maxRevision();
  const lastTurns = new Map<string, NonNullable<MeetingDetailView['turn']>>();
  const memoryExtension = createMeetingMemoryServiceExtension(deps, requireMeeting);
  const knowledge = createMeetingKnowledgeService(deps, (id) => {
    if (requireMeeting(id).status !== 'active') throw ApiError.conflict('会议结束后不能修改知识授权');
  });
  let lastRequestCleanupAt = 0;
  function cleanupExpiredRequests(now = Date.now()): void {
    if (now - lastRequestCleanupAt < REQUEST_RETENTION_MS) return;
    lastRequestCleanupAt = now;
    runtime.deleteExpiredRequests(new Date(now - REQUEST_RETENTION_MS).toISOString());
  }
  cleanupExpiredRequests();
  recoverInterruptedMeetingTurns({ repo, runtime, publish });

  function scheduleCaptureIfFinished(meetingId: string): void {
    if (repo.findById(meetingId)?.status !== 'finished') return;
    try { deps.onMeetingFinished?.(meetingId); } catch { /* 候选整理不影响会议 */ }
  }

  function busFor(meetingId: string): RunEventBus<MeetingEvent> {
    let bus = buses.get(meetingId);
    if (!bus) {
      const raw = createRunEventBus<MeetingEvent>({ maxBuffer: MEETING_BUS_MAX_BUFFER });
      bus = {
        ...raw,
        publish(event) {
          raw.publish(event);
          notify(meetingId, event);
        },
      };
      buses.set(meetingId, bus);
    }
    return bus;
  }

  function notify(meetingId: string, event: MeetingEvent): void {
    try {
      deps.onEvent?.(meetingId, event);
    } catch {
      // 事件日志是旁路，写入失败不影响会议主链路
    }
  }

  function requireMeeting(id: string): MeetingRecord {
    const meeting = repo.findById(id);
    if (!meeting) throw ApiError.notFound('会议', id);
    return meeting;
  }

  const conclusions = createMeetingConclusionService({
    repo: createMeetingConclusionRepository(deps.db),
    requireMeeting,
    listMessages: (meetingId) => repo.listMessages(meetingId),
    resolveTarget: deps.resolveTarget,
    complete: deps.complete,
    getMemberName: deps.getMemberName,
  });

  function assertMembers(input: MeetingCreateInput): void {
    const seen = new Set<string>();
    for (const memberId of input.memberIds) {
      if (seen.has(memberId)) throw new ApiError('VALIDATION_ERROR', '成员不能重复');
      seen.add(memberId);
      const name = deps.getMemberName(memberId);
      if (!name) throw new ApiError('VALIDATION_ERROR', `成员不存在或已删除：${memberId}`);
    }
    if (input.knowledgeEnabled === true
      && (!input.knowledgeBaseId || !knowledgeBases.findById(input.knowledgeBaseId))) {
      throw ApiError.validation('所选知识库不存在');
    }
    // 会议共用模型必须可解析（成员未配模型时跟随系统默认，此处统一预检快速失败）
    deps.resolveTarget(input.modelId ?? null);
  }

  function publish(meetingId: string, event: MeetingEvent): void {
    const bus = buses.get(meetingId);
    if (bus) bus.publish(event);
    else notify(meetingId, event);
  }

  return {
    create(input) {
      assertMembers(input);
      return repo.create({
        topic: input.topic,
        memberIds: input.memberIds,
        mode: input.mode,
        modelId: input.modelId ?? null,
        memoryReadEnabled: input.memoryReadEnabled,
        memoryCaptureEnabled: input.memoryCaptureEnabled,
        storyRecallEnabled: input.storyRecallEnabled,
        knowledgeEnabled: input.knowledgeEnabled,
        knowledgeBaseId: input.knowledgeBaseId,
      });
    },

    list() {
      return repo.list();
    },

    getDetail(id) {
      const meeting = repo.findById(id);
      if (!meeting) return null;
      const messages = repo.listMessages(id);
      const members = meeting.memberIds.map((memberId) => {
        const name = deps.getMemberName(memberId);
        return name ? { id: memberId, name } : { id: memberId, name: '', missing: true };
      });
      const current = active.get(id);
      const latest = runtime.latestTurn(id);
      return {
        meeting,
        messages,
        members,
        turnActive: Boolean(current),
        turn: current
          ? { id: current.id, revision: current.revision, state: 'running' }
          : lastTurns.get(id) ?? (latest ? {
            id: latest.id, revision: latest.revision, state: latest.state,
          } : null),
      };
    },

    getKnowledgeGrant: (id) => { requireMeeting(id); return knowledge.get(id); },
    updateKnowledgeGrant: (id, input) => knowledge.update(id, input),

    updateMode(meetingId, mode: MeetingMode) {
      const meeting = requireMeeting(meetingId);
      if (meeting.status !== 'active') throw ApiError.conflict('会议已结束，不能切换调度');
      repo.updateMode(meetingId, mode);
      publish(meetingId, {
        event: 'meeting_status',
        data: {
          meetingId,
          status: meeting.status,
          mode,
          autoRounds: repo.findById(meetingId)?.autoRounds ?? 0,
        },
      });
    },

    submitTurn(meetingId, content, clientRequestId): SubmitTurnResult {
      return submitMeetingTurn({
        meetingId, content, clientRequestId, deps, repo, runtime, active, lastTurns,
        busFor, publish, requireMeeting,
        nextRevision: () => ++turnRevision,
        cleanupRequests: cleanupExpiredRequests,
        onTurnSettled: scheduleCaptureIfFinished,
      });
    },
    async stopCurrentTurn(meetingId) {
      requireMeeting(meetingId);
      const turn = active.get(meetingId);
      if (!turn) return { stopped: false };
      turn.stopped = true;
      turn.abort.abort();
      await turn.done;
      return { stopped: true };
    },

    finish(meetingId) {
      const meeting = requireMeeting(meetingId);
      if (meeting.status !== 'active') return;
      active.get(meetingId)?.abort.abort();
      repo.finalize(meetingId, 'finished');
      publish(meetingId, {
        event: 'meeting_status',
        data: {
          meetingId,
          status: 'finished',
          mode: repo.findById(meetingId)?.mode ?? meeting.mode,
          autoRounds: repo.findById(meetingId)?.autoRounds ?? 0,
        },
      });
      buses.get(meetingId)?.close();
      // 缓冲回收：已结束会议的观测一律回落落库回放，避免 buses 随会议数无限增长
      buses.delete(meetingId);
      // 有活动 turn 时等其 finally 落库后再整理；无 turn 才可立即调度。
      if (!active.has(meetingId)) scheduleCaptureIfFinished(meetingId);
    },

    abort(meetingId) {
      const meeting = repo.findById(meetingId);
      if (!meeting) return;
      active.get(meetingId)?.abort.abort();
      if (meeting.status === 'active') {
        repo.finalize(meetingId, 'aborted');
        publish(meetingId, {
          event: 'meeting_status',
          data: {
            meetingId,
            status: 'aborted',
            mode: meeting.mode,
            autoRounds: meeting.autoRounds,
          },
        });
        buses.get(meetingId)?.close();
        buses.delete(meetingId);
      }
    },

    isActive(meetingId) {
      return active.has(meetingId);
    },

    observe(meetingId) {
      const meeting = repo.findById(meetingId);
      // 契约：仅活跃会议返回实时流；结束/跨进程的会议由调用方落库回放后结束连接
      if (!meeting || meeting.status !== 'active') return null;
      return busFor(meetingId).subscribeLive();
    },

    getConclusion: (meetingId) => conclusions.getConclusion(meetingId),
    generateConclusion: (meetingId) => conclusions.generateConclusion(meetingId),
    updateConclusion: (meetingId, input) => conclusions.updateConclusion(meetingId, input),
    listActionItems: (meetingId) => conclusions.listActionItems(meetingId),
    createActionItem: (meetingId, input) => conclusions.createActionItem(meetingId, input),
    updateActionItem: (meetingId, itemId, input) =>
      conclusions.updateActionItem(meetingId, itemId, input),
    ...memoryExtension,
  };
}

export type { MeetingDetailView };
