'use client';

import * as React from 'react';
import { API } from '@/lib/api/endpoints';
import { ApiClientError, apiGet, apiPost, apiSend } from '@/lib/api/client';
import type { MeetingDetailView } from '@wbfm/shared/types';
import type { MeetingMode } from '@wbfm/shared/schemas';
import {
  clearQueuedTurns,
  enqueueTurn,
  markTurnSent,
  removeQueuedTurn,
  returnTurnToQueue,
  takeNextTurn,
  type MeetingOutboxState,
} from './meeting-outbox';
import { createMeetingRequestId } from '@/lib/api/meeting-view';

interface Options {
  meetingId: string | null;
  active: boolean;
  serverBusy: boolean;
  idleRevision?: number;
  calibrationReady?: boolean;
  onError?: (message: string) => void;
}

/** 舞台会议命令：所有调度仍由服务端决定；本地只做 FIFO 与请求幂等。 */
export function useMeetingCommands({ meetingId, active, serverBusy, idleRevision = 0, calibrationReady = true, onError }: Options) {
  const [outbox, setOutbox] = React.useState<MeetingOutboxState>({ queued: [], sending: null });
  const [stopping, setStopping] = React.useState(false);
  const [ending, setEnding] = React.useState(false);
  const [waitReason, setWaitReason] = React.useState<'busy' | 'backoff' | 'exhausted' | null>(null);
  const waitReasonRef = React.useRef<typeof waitReason>(null);
  const [idleBarrier, setIdleBarrier] = React.useState<number | null>(null);
  const failuresRef = React.useRef(0);
  const retryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleBarrierRef = React.useRef<number | null>(null);
  const idleRevisionRef = React.useRef(idleRevision);
  idleRevisionRef.current = idleRevision;
  const sendingRef = React.useRef(false);
  const endingRef = React.useRef(false);
  const sendSettledRef = React.useRef<Promise<boolean> | null>(null);
  const outboxRef = React.useRef(outbox);
  outboxRef.current = outbox;
  const busyRef = React.useRef(serverBusy);
  busyRef.current = serverBusy;
  const mountedRef = React.useRef(true);
  const onErrorRef = React.useRef(onError);
  onErrorRef.current = onError;
  const meetingIdRef = React.useRef(meetingId);
  meetingIdRef.current = meetingId;
  const meetingGenerationRef = React.useRef(0);
  const lastMeetingIdRef = React.useRef<string | null | undefined>(undefined);

  React.useEffect(() => {
    // StrictMode 会 setup→cleanup→setup；每次 setup 都必须重新标记为已挂载。
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    // 同一路径切会：旧 outbox、在途 POST 回调和退避计时器必须按会议代际失效。
    if (lastMeetingIdRef.current === meetingId) return;
    lastMeetingIdRef.current = meetingId;
    meetingGenerationRef.current += 1;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    failuresRef.current = 0;
    waitReasonRef.current = null;
    setWaitReason(null);
    idleBarrierRef.current = null;
    setIdleBarrier(null);
    sendingRef.current = false;
    sendSettledRef.current = null;
    endingRef.current = false;
    setEnding(false);
    setStopping(false);
    const empty: MeetingOutboxState = { queued: [], sending: null };
    outboxRef.current = empty;
    setOutbox(empty);
  }, [meetingId]);

  const sendNext = React.useCallback(async () => {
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
  }, [active, meetingId, idleRevision, calibrationReady]);

  React.useEffect(() => {
    if (waitReason !== 'busy' || !meetingId || !active) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void apiGet<MeetingDetailView>(API.meeting(meetingId)).then((detail) => {
        if (!cancelled && !detail.turnActive) {
          waitReasonRef.current = null;
          setWaitReason(null);
        }
      }).catch(() => {
        // 单次校准失败不打断发送等待；下个 2s 周期继续查询，卸载后由 cancelled 停止更新。
      });
    }, 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [active, meetingId, waitReason]);

  React.useEffect(() => {
    if (idleBarrierRef.current !== null && idleRevision > idleBarrierRef.current) {
      idleBarrierRef.current = null;
      setIdleBarrier(null);
    }
    if (!serverBusy && waitReasonRef.current === 'busy') {
      waitReasonRef.current = null;
      setWaitReason(null);
    }
  }, [serverBusy, idleRevision]);

  const waitingForTurn = idleBarrier !== null && idleRevision <= idleBarrier;
  React.useEffect(() => {
    if (!active || ending || !calibrationReady || serverBusy || waitReason || waitingForTurn || outbox.sending || outbox.queued.length === 0) return;
    void sendNext();
  }, [active, ending, calibrationReady, serverBusy, waitReason, waitingForTurn, outbox.sending, outbox.queued.length, sendNext]);

  const submit = React.useCallback((content: string) => {
    if (!active) return;
    waitReasonRef.current = null;
    setWaitReason(null);
    failuresRef.current = 0;
    const next = enqueueTurn(outboxRef.current, content, createMeetingRequestId());
    outboxRef.current = next;
    setOutbox(next);
  }, [active]);

  const remove = React.useCallback((key: string) => {
    const next = removeQueuedTurn(outboxRef.current, key);
    outboxRef.current = next;
    setOutbox(next);
  }, []);

  const clear = React.useCallback(() => {
    const next = clearQueuedTurns(outboxRef.current);
    outboxRef.current = next;
    setOutbox(next);
  }, []);

  const setMode = React.useCallback(async (mode: MeetingMode) => {
    if (!meetingId) return;
    try {
      await apiSend('PATCH', API.meetingMode(meetingId), { mode });
    } catch (error) {
      onErrorRef.current?.(error instanceof Error ? error.message : '切换模式失败');
    }
  }, [meetingId]);

  const stopTurn = React.useCallback(async () => {
    if (!meetingId || stopping) return;
    const meeting = meetingId;
    const generation = meetingGenerationRef.current;
    const stale = () => meetingIdRef.current !== meeting || meetingGenerationRef.current !== generation;
    setStopping(true);
    try {
      // POST /turns 可能仍在读取请求体；先等它注册/失败，避免 stop 先到而漏掉新 turn。
      await sendSettledRef.current;
      if (stale()) return;
      await apiPost(API.meetingStopTurn(meeting));
    } catch (error) {
      if (!stale()) onErrorRef.current?.(error instanceof Error ? error.message : '停止失败');
    } finally {
      if (mountedRef.current && !stale()) setStopping(false);
    }
  }, [meetingId, stopping]);

  const finish = React.useCallback(async (abort = false) => {
    if (!meetingId || ending) return;
    const meeting = meetingId;
    const generation = meetingGenerationRef.current;
    const stale = () => meetingIdRef.current !== meeting || meetingGenerationRef.current !== generation;
    endingRef.current = true;
    setEnding(true);
    try {
      // 等待在途 turns POST 注册完成；失败时保留队列并中止结束，避免“先 finish 后 turn 409”。
      const pending = sendSettledRef.current;
      if (pending && !(await pending)) return;
      if (stale()) return;
      await apiPost(abort ? API.meetingAbort(meeting) : API.meetingFinish(meeting));
      if (stale()) return;
      const next = clearQueuedTurns(outboxRef.current);
      outboxRef.current = next;
      setOutbox(next);
    } catch (error) {
      if (!stale()) onErrorRef.current?.(error instanceof Error ? error.message : '结束会议失败');
    } finally {
      if (!stale()) {
        endingRef.current = false;
        if (mountedRef.current) setEnding(false);
      }
    }
  }, [ending, meetingId]);

  return {
    queued: outbox.queued,
    sending: outbox.sending,
    waitReason,
    idleBarrier,
    stopping,
    ending,
    submit,
    remove,
    clear,
    setMode,
    stopTurn,
    finish,
  };
}
