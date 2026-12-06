'use client';

import * as React from 'react';
import { API } from '@/lib/api/endpoints';
import { ApiClientError, apiGet, apiPost, apiSend } from '@/lib/api/client';
import type { MeetingDetailView } from '@wbfm/shared/types';
import type { MeetingMode } from '@wbfm/shared/schemas';
import {
  clearQueuedTurns,
  createRequestId,
  enqueueTurn,
  markTurnSent,
  removeQueuedTurn,
  returnTurnToQueue,
  takeNextTurn,
  type MeetingOutboxState,
} from './meeting-outbox';

interface Options {
  meetingId: string | null;
  active: boolean;
  serverBusy: boolean;
  idleRevision?: number;
  onError?: (message: string) => void;
}

/** 舞台会议命令：所有调度仍由服务端决定；本地只做 FIFO 与请求幂等。 */
export function useMeetingCommands({ meetingId, active, serverBusy, idleRevision = 0, onError }: Options) {
  const [outbox, setOutbox] = React.useState<MeetingOutboxState>({ queued: [], sending: null });
  const [stopping, setStopping] = React.useState(false);
  const [ending, setEnding] = React.useState(false);
  const [retryBlocked, setRetryBlocked] = React.useState(false);
  const [idleBarrier, setIdleBarrier] = React.useState<number | null>(null);
  const idleBarrierRef = React.useRef<number | null>(null);
  const sendingRef = React.useRef(false);
  const outboxRef = React.useRef(outbox);
  outboxRef.current = outbox;
  const busyRef = React.useRef(serverBusy);
  busyRef.current = serverBusy;
  const mountedRef = React.useRef(true);
  const onErrorRef = React.useRef(onError);
  onErrorRef.current = onError;

  React.useEffect(() => () => { mountedRef.current = false; }, []);

  const sendNext = React.useCallback(async () => {
    if (!meetingId || !active) return;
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
    try {
      const result = await apiPost<{ triggered: boolean; replayed?: boolean }>(API.meetingTurns(meetingId), {
        content: item.content,
        clientRequestId: item.requestId,
      });
      // 真正触发模型时等下一个 idle/stopped；无 @ 消息不产生 turn，可直接发下一条。
      if (result.triggered && !result.replayed) {
        idleBarrierRef.current = idleRevision;
        setIdleBarrier(idleRevision);
      }
      if (!mountedRef.current) return;
      const next = markTurnSent(outboxRef.current, item.key);
      outboxRef.current = next;
      setOutbox(next);
    } catch (error) {
      if (!mountedRef.current) return;
      const status = error instanceof ApiClientError ? error.status : 0;
      const next = returnTurnToQueue(outboxRef.current, item.key);
      outboxRef.current = next;
      setOutbox(next);
      if (status === 409) setRetryBlocked(true);
      else onErrorRef.current?.(error instanceof Error ? error.message : '发送失败');
    } finally {
      sendingRef.current = false;
    }
  }, [active, meetingId, idleRevision]);

  React.useEffect(() => {
    if (!retryBlocked || !meetingId || !active) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void apiGet<MeetingDetailView>(API.meeting(meetingId)).then((detail) => {
        if (!cancelled && !detail.turnActive) setRetryBlocked(false);
      }).catch(() => undefined);
    }, 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [active, meetingId, retryBlocked]);

  React.useEffect(() => {
    if (idleBarrierRef.current !== null && idleRevision > idleBarrierRef.current) {
      idleBarrierRef.current = null;
      setIdleBarrier(null);
    }
    if (!serverBusy) setRetryBlocked(false);
  }, [serverBusy, idleRevision]);

  const waitingForTurn = idleBarrier !== null && idleRevision <= idleBarrier;
  React.useEffect(() => {
    if (!active || serverBusy || retryBlocked || waitingForTurn || outbox.sending || outbox.queued.length === 0) return;
    void sendNext();
  }, [active, serverBusy, retryBlocked, waitingForTurn, outbox.sending, outbox.queued.length, sendNext]);

  const submit = React.useCallback((content: string) => {
    if (!active) return;
    setRetryBlocked(false);
    const next = enqueueTurn(outboxRef.current, content, createRequestId());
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
    setStopping(true);
    try {
      await apiPost(API.meetingStopTurn(meetingId));
    } catch (error) {
      onErrorRef.current?.(error instanceof Error ? error.message : '停止失败');
    } finally {
      if (mountedRef.current) setStopping(false);
    }
  }, [meetingId, stopping]);

  const finish = React.useCallback(async (abort = false) => {
    if (!meetingId || ending) return;
    setEnding(true);
    try {
      await apiPost(abort ? API.meetingAbort(meetingId) : API.meetingFinish(meetingId));
      const next = clearQueuedTurns(outboxRef.current);
      outboxRef.current = next;
      setOutbox(next);
    } catch (error) {
      onErrorRef.current?.(error instanceof Error ? error.message : '结束会议失败');
    } finally {
      if (mountedRef.current) setEnding(false);
    }
  }, [ending, meetingId]);

  return {
    queued: outbox.queued,
    sending: outbox.sending,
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
