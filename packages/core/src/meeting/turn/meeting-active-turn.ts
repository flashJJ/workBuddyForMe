import type { MeetingRepository } from '@wbfm/database';
import type { MeetingRecord } from '@wbfm/shared/types';
import type { RunEventBus } from '../../agents/runtime/run-event-bus';
import { runMeetingTurn } from '../meeting-runner';
import type { MeetingEvent, MeetingServiceDeps } from '../meeting-types';

export interface ActiveTurn {
  id: string;
  abort: AbortController;
  done: Promise<void>;
  stopped: boolean;
  revision: number;
  requestKey?: string | null;
  result?: import('../meeting-types').SubmitTurnResult;
  resolveDone: () => void;
}

interface RunActiveTurnArgs {
  deps: MeetingServiceDeps;
  repo: MeetingRepository;
  bus: RunEventBus<MeetingEvent>;
  meeting: MeetingRecord;
  content: string;
  speakerIds: string[];
  turn: ActiveTurn;
  isCurrent: () => boolean;
  release: () => void;
  onSettled?: (turn: NonNullable<import('@wbfm/shared/types').MeetingDetailView['turn']>) => void;
  /** 完整 runner finally 后触发；用于 finished 后的记忆候选整理。 */
  onTurnSettled?: () => void;
}

/** 完整 turn 的后台执行与唯一收敛点；旧 turn 不得释放新 turn。 */
export function startActiveTurn(args: RunActiveTurnArgs): void {
  const { deps, repo, bus, meeting, content, speakerIds, turn } = args;
  void (async () => {
    try {
      await runMeetingTurn(deps, repo, bus, {
        meeting,
        userContent: content,
        mode: meeting.mode,
        initialSpeakerIds: speakerIds,
        signal: turn.abort.signal,
        turnRevision: turn.revision,
        turnId: turn.id,
        knowledgeBudget: { remaining: 4 },
        isTurnCurrent: args.isCurrent,
        onSpeakerError: (_speakerId, _message) => {
          bus.publish({
            event: 'error',
            data: { code: 'MEETING_SPEAK_FAILED', message: 'MEETING_SPEAK_FAILED' },
          });
        },
      });
    } catch (error) {
      if (!turn.abort.signal.aborted) {
        bus.publish({
          event: 'error',
          data: {
            code: 'MEETING_TURN_FAILED',
            message: 'MEETING_TURN_FAILED',
          },
        });
      }
    } finally {
      if (args.isCurrent()) args.release();
      if (turn.stopped && meeting.mode !== 'manual' && repo.findById(meeting.id)?.mode === meeting.mode) {
        repo.updateMode(meeting.id, 'manual');
        const current = repo.findById(meeting.id)!;
        bus.publish({
          event: 'meeting_status',
          data: {
            meetingId: meeting.id,
            status: current.status,
            mode: 'manual',
            autoRounds: current.autoRounds,
          },
        });
      }
      args.onSettled?.({ id: turn.id, revision: turn.revision, state: turn.stopped ? 'stopped' : 'idle' });
      bus.publish({
        event: 'meeting_turn_state',
        data: {
          meetingId: meeting.id,
          turnId: turn.id,
          revision: turn.revision,
          state: turn.stopped ? 'stopped' : 'idle',
        },
      });
      args.onTurnSettled?.();
      turn.resolveDone();
    }
  })();
}

export function createActiveTurn(
  revision: number,
  requestKey: string | null = null,
): ActiveTurn & { resolveDone: () => void } {
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  return {
    id: `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    abort: new AbortController(),
    done,
    stopped: false,
    revision,
    requestKey,
    resolveDone,
  };
}
