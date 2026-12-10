import { createHash } from 'node:crypto';
import type { MeetingRepository, MeetingTurnRuntimeRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { MEETING_LIMITS } from '@wbfm/shared/schemas';
import { parseMentionNames, mapMentionsToIds } from '../meeting-protocol';
import type { MeetingEvent, MeetingServiceDeps, SubmitTurnResult } from '../meeting-types';
import { createActiveTurn, startActiveTurn, type ActiveTurn } from './meeting-active-turn';
import type { RunEventBus } from '../../agents/runtime/run-event-bus';

interface SubmitMeetingTurnArgs {
  meetingId: string;
  content: string;
  clientRequestId?: string;
  deps: MeetingServiceDeps;
  repo: MeetingRepository;
  runtime: MeetingTurnRuntimeRepository;
  active: Map<string, ActiveTurn>;
  lastTurns: Map<string, NonNullable<import('@wbfm/shared/types').MeetingDetailView['turn']>>;
  busFor: (meetingId: string) => RunEventBus<MeetingEvent>;
  publish: (meetingId: string, event: MeetingEvent) => void;
  requireMeeting: (meetingId: string) => import('@wbfm/shared/types').MeetingRecord;
  nextRevision: () => number;
  cleanupRequests: () => void;
  onTurnSettled: (meetingId: string) => void;
}

/** 一次用户提交的幂等裁决、消息落库与后台 turn 启动；不等待模型完成。 */
export function submitMeetingTurn(args: SubmitMeetingTurnArgs): SubmitTurnResult {
  const {
    meetingId,
    content,
    clientRequestId,
    deps,
    repo,
    runtime,
    active,
    lastTurns,
    busFor,
    publish,
    requireMeeting,
    nextRevision,
    cleanupRequests,
    onTurnSettled,
  } = args;
  cleanupRequests();
  const requestHash = clientRequestId ? createHash('sha256').update(content).digest('hex') : null;
  const replayPrior = (): SubmitTurnResult | null => {
    if (!clientRequestId || !requestHash) return null;
    const prior = runtime.findRequest(meetingId, clientRequestId);
    if (!prior) return null;
    if (prior.requestHash !== requestHash)
      throw ApiError.conflict('同一 requestId 不能提交不同内容');
    if ((prior.state === 'completed' || prior.state === 'interrupted') && prior.resultJson) {
      return { ...(JSON.parse(prior.resultJson) as SubmitTurnResult), replayed: true };
    }
    const current = active.get(meetingId);
    if (current?.requestKey === clientRequestId && current.result) {
      return { ...current.result, replayed: true };
    }
    throw ApiError.conflict('该请求正在处理或已中断，请校准会议状态后重试');
  };
  const priorResult = replayPrior();
  if (priorResult) return priorResult;
  const meeting = requireMeeting(meetingId);
  if (meeting.status !== 'active') throw ApiError.conflict('会议已结束');
  if (active.has(meetingId)) throw ApiError.conflict('上一位成员还在发言，请稍候');
  if (content.length > MEETING_LIMITS.TURN_CONTENT_MAX) {
    throw new ApiError('VALIDATION_ERROR', '发言过长');
  }
  if (clientRequestId && requestHash) {
    const claimed = runtime.createRequest({ meetingId, clientRequestId, requestHash });
    if (!claimed) {
      const replayed = replayPrior();
      if (replayed) return replayed;
      throw ApiError.conflict('该请求已被其他提交接管');
    }
  }

  let startingTurn: ActiveTurn | null = null;
  let turnLaunched = false;
  try {
    const members = meeting.memberIds
      .map((id) => ({ id, name: deps.getMemberName(id) }))
      .filter((member): member is { id: string; name: string } => Boolean(member.name));
    let speakerIds: string[] = [];
    if (meeting.mode === 'manual') {
      speakerIds = mapMentionsToIds(parseMentionNames(content), members);
    } else if (meeting.mode === 'all') {
      speakerIds = [...meeting.memberIds];
    } else {
      speakerIds = [meeting.memberIds[0]!];
    }

    const userMessage = repo.appendMessage({
      meetingId,
      speakerKind: 'user',
      speakerId: null,
      speakerName: '用户',
      content,
    });
    publish(meetingId, { event: 'meeting_message', data: { meetingId, message: userMessage } });

    if (speakerIds.length === 0) {
      const result = { triggered: false, speakerIds: [] };
      if (clientRequestId) {
        runtime.completeRequest({
          meetingId,
          clientRequestId,
          resultJson: JSON.stringify(result),
        });
      }
      return result;
    }

    const turn = createActiveTurn(nextRevision(), clientRequestId ?? null);
    startingTurn = turn;
    const bus = busFor(meetingId);
    active.set(meetingId, turn);
    runtime.createTurn({
      id: turn.id,
      meetingId,
      revision: turn.revision,
      requestKey: clientRequestId ?? null,
    });
    lastTurns.set(meetingId, { id: turn.id, revision: turn.revision, state: 'running' });
    bus.publish({
      event: 'meeting_turn_state',
      data: { meetingId, turnId: turn.id, revision: turn.revision, state: 'running' },
    });
    startActiveTurn({
      deps,
      repo,
      bus,
      meeting,
      content,
      speakerIds,
      turn,
      isCurrent: () => active.get(meetingId) === turn,
      release: () => active.delete(meetingId),
      onSettled: (settled) => {
        if (settled.state !== 'idle' && settled.state !== 'stopped') {
          throw new Error(`会议 turn 收尾状态非法：${settled.state}`);
        }
        runtime.finishTurn(turn.id, settled.state);
        lastTurns.set(meetingId, settled);
      },
      onTurnSettled: () => onTurnSettled(meetingId),
    });
    // startActiveTurn 同步返回后，模型执行已由后台接管；之后的账本异常不得补偿/abort live turn。
    turnLaunched = true;

    const result = { triggered: true, speakerIds };
    turn.result = result;
    if (clientRequestId) {
      runtime.completeRequest({
        meetingId,
        clientRequestId,
        resultJson: JSON.stringify(result),
        turnId: turn.id,
      });
    }
    return result;
  } catch (error) {
    if (turnLaunched) throw error;
    const launchFailed = startingTurn !== null && active.get(meetingId) === startingTurn;
    if (launchFailed && startingTurn) {
      active.delete(meetingId);
      startingTurn.abort.abort();
      runtime.finishTurn(startingTurn.id, 'interrupted');
      lastTurns.set(meetingId, {
        id: startingTurn.id,
        revision: startingTurn.revision,
        state: 'interrupted',
      });
    }
    if (clientRequestId && (!startingTurn || launchFailed)) {
      runtime.completeRequest({
        meetingId,
        clientRequestId,
        state: 'interrupted',
        resultJson: JSON.stringify({ triggered: false, speakerIds: [], interrupted: true }),
      });
    }
    throw error;
  }
}
