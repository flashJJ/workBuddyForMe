/** 会议舞台 turn 发送管线（从 use-meeting-commands.ts 外提，守 260 行预警） */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { API } from '@/lib/api/endpoints';
import { ApiClientError, apiPost } from '@/lib/api/client';
import {
  markTurnSent, returnTurnToQueue, takeNextTurn, type MeetingOutboxState,
} from '../meeting-outbox';

type WaitReason = 'busy' | 'backoff' | 'exhausted' | null;

export interface MeetingSendContext {
  meetingId: string | null;
  active: boolean;
  calibrationReady: boolean;
  idleRevision: number;
  endingRef: MutableRefObject<boolean>;
  waitReasonRef: MutableRefObject<WaitReason>;
  meetingGenerationRef: MutableRefObject<number>;
  idleBarrierRef: MutableRefObject<number | null>;
  outboxRef: MutableRefObject<MeetingOutboxState>;
  sendingRef: MutableRefObject<boolean>;
  sendSettledRef: MutableRefObject<Promise<boolean> | null>;
  busyRef: MutableRefObject<boolean>;
  mountedRef: MutableRefObject<boolean>;
  meetingIdRef: MutableRefObject<string | null>;
  failuresRef: MutableRefObject<number>;
  retryTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  idleRevisionRef: MutableRefObject<number>;
  setOutbox: Dispatch<SetStateAction<MeetingOutboxState>>;
  setWaitReason: Dispatch<SetStateAction<WaitReason>>;
  setIdleBarrier: Dispatch<SetStateAction<number | null>>;
  onErrorRef: MutableRefObject<((message: string) => void) | undefined>;
}

export async function sendNextMeetingTurn(ctx: MeetingSendContext): Promise<void> {
  const {
    meetingId, active, calibrationReady, idleRevision, endingRef, waitReasonRef, meetingGenerationRef,
    idleBarrierRef, outboxRef, sendingRef, sendSettledRef, busyRef, mountedRef, meetingIdRef,
    failuresRef, retryTimerRef, idleRevisionRef, setOutbox, setWaitReason, setIdleBarrier, onErrorRef,
  } = ctx;
    const meeting = meetingId;
    if (!meeting || !active || endingRef.current || !calibrationReady || waitReasonRef.current === 'backoff' || waitReasonRef.current === 'exhausted') return;
    const generation = meetingGenerationRef.current;
    const barrier = idleBarrierRef.current;
    if (barrier !== null) {
      if (idleRevision <= barrier) return;
      idleBarrierRef.current = null;
      setIdleBarrier(null);
    }
    const taken = takeNextTurn(outboxRef.current, busyRef.current);
    if (!taken.turn || sendingRef.current) return;
    sendingRef.current = true;
    outboxRef.current = taken.state;
    setOutbox(taken.state);
    const item = taken.turn;
    const revisionAtSend = idleRevision;
    let settle!: (sent: boolean) => void;
    sendSettledRef.current = new Promise<boolean>((resolve) => { settle = resolve; });
    let sent = false;
    const stale = () => meetingIdRef.current !== meeting || meetingGenerationRef.current !== generation;
    try {
      const result = await apiPost<{ triggered: boolean; replayed?: boolean }>(API.meetingTurns(meeting), {
        content: item.content,
        clientRequestId: item.requestId,
      });
      if (stale()) return;
      failuresRef.current = 0;
      waitReasonRef.current = null;
      setWaitReason(null);
      // idle 可能先于 POST 响应到达；revision 每个 turn 单调递增，观察到变化即无需再等下一个 idle。
      const latestRevision = idleRevisionRef.current;
      const turnStateObserved = latestRevision > revisionAtSend;
      if (result.triggered && !result.replayed && !turnStateObserved) {
        idleBarrierRef.current = latestRevision;
        setIdleBarrier(latestRevision);
      }
      if (!mountedRef.current) return;
      const next = markTurnSent(outboxRef.current, item.key);
      outboxRef.current = next;
      setOutbox(next);
      sent = true;
    } catch (error) {
      if (!mountedRef.current || stale()) return;
      const status = error instanceof ApiClientError ? error.status : 0;
      const next = returnTurnToQueue(outboxRef.current, item.key);
      outboxRef.current = next;
      setOutbox(next);
      if (status === 409) {
        waitReasonRef.current = 'busy';
        setWaitReason('busy');
      } else {
        failuresRef.current += 1;
        if (failuresRef.current <= 3) {
          waitReasonRef.current = 'backoff';
          setWaitReason('backoff');
          const delay = Math.min(8000, 500 * 2 ** (failuresRef.current - 1));
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            if (!mountedRef.current || stale()) return;
            waitReasonRef.current = null;
            setWaitReason(null);
          }, delay);
        } else {
          waitReasonRef.current = 'exhausted';
          setWaitReason('exhausted');
          onErrorRef.current?.(error instanceof Error ? error.message : '发送失败，已停止自动重试');
        }
      }
    } finally {
      if (!stale()) {
        sendingRef.current = false;
        sendSettledRef.current = null;
      }
      settle(sent);
    }
}
