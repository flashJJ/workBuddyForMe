import type { MeetingRepository, MeetingTurnRuntimeRepository } from '@wbfm/database';
import type { MeetingEvent } from '../meeting-types';

interface RecoveryDeps {
  repo: MeetingRepository;
  runtime: MeetingTurnRuntimeRepository;
  publish: (meetingId: string, event: MeetingEvent) => void;
}

/**
 * 新进程没有旧 AbortController/模型流：遗留 running 只能对账为 interrupted，
 * 不能自动重放，也不能改写成 idle 假装回答正常完成。会议终态保持不变。
 */
export function recoverInterruptedMeetingTurns(deps: RecoveryDeps): number {
  const running = deps.runtime.listRunningTurns();
  const recoveredRequestKeys = new Set<string>();
  for (const turn of running) {
    const meeting = deps.repo.findById(turn.meetingId);
    if (!meeting || meeting.status !== 'active') {
      deps.runtime.interruptTurn(turn.id);
      continue;
    }
    deps.runtime.interruptTurn(turn.id);
    if (turn.requestKey) {
      recoveredRequestKeys.add(`${turn.meetingId}\0${turn.requestKey}`);
      deps.runtime.completeRequest({
        meetingId: turn.meetingId,
        clientRequestId: turn.requestKey,
        state: 'interrupted',
        resultJson: JSON.stringify({ triggered: true, speakerIds: [], interrupted: true, turnId: turn.id }),
        turnId: turn.id,
      });
    }
    deps.publish(turn.meetingId, {
      event: 'meeting_turn_state',
      data: {
        meetingId: turn.meetingId,
        turnId: turn.id,
        revision: turn.revision,
        state: 'interrupted',
      },
    });
  }
  for (const request of deps.runtime.listProcessingRequests()) {
    const key = `${request.meetingId}\0${request.clientRequestId}`;
    if (recoveredRequestKeys.has(key)) continue;
    deps.runtime.completeRequest({
      meetingId: request.meetingId,
      clientRequestId: request.clientRequestId,
      state: 'interrupted',
      resultJson: JSON.stringify({
        triggered: false, speakerIds: [], interrupted: true, turnId: request.turnId,
      }),
      turnId: request.turnId,
    });
  }
  return running.length;
}
