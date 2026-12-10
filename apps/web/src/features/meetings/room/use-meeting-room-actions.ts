'use client';

import * as React from 'react';
import { API } from '@/lib/api/endpoints';
import { apiPost, apiSend } from '@/lib/api/client';
import { createMeetingRequestId } from '@/lib/api/meeting-view';
import type { MeetingMode } from '@wbfm/shared/schemas';

interface PendingRequest {
  meetingId: string;
  id: string;
  content: string;
}

/** 会场写操作；同一草稿的未知结果重试沿用 requestId，确认成功或改内容后换键。 */
export function useMeetingRoomActions(
  meetingId: string | null,
  currentMode: MeetingMode | null | undefined,
) {
  const pendingRequestRef = React.useRef<PendingRequest | null>(null);

  React.useEffect(() => {
    pendingRequestRef.current = null;
  }, [meetingId]);

  const sendTurn = React.useCallback(async (content: string, mode: MeetingMode) => {
    if (!meetingId) return { interrupted: false as const };
    // 先确保模式切换落库，再发本轮，避免服务端按旧模式选择下一位。
    if (currentMode !== mode) {
      // 模式同步失败不阻断发言；turn 仍以服务端当前模式执行并由后续详情校准。
      await apiSend('PATCH', API.meetingMode(meetingId), { mode }).catch(() => null);
    }
    const normalizedContent = content.trim();
    let pending = pendingRequestRef.current;
    if (!pending || pending.meetingId !== meetingId || pending.content !== normalizedContent) {
      pending = { meetingId, id: createMeetingRequestId(), content: normalizedContent };
      pendingRequestRef.current = pending;
    }
    const requestId = pending.id;
    const result = await apiPost<{ interrupted?: boolean }>(API.meetingTurns(meetingId), {
      content: normalizedContent,
      clientRequestId: requestId,
    });
    if (result?.interrupted) {
      // 中断事实不是发送成功：保留草稿，并让下一次显式点击使用新 requestId。
      if (pendingRequestRef.current?.id === requestId) pendingRequestRef.current = null;
      return { interrupted: true as const };
    }
    if (pendingRequestRef.current?.meetingId === meetingId && pendingRequestRef.current.id === requestId) {
      pendingRequestRef.current = null;
    }
    return { interrupted: false as const };
  }, [meetingId, currentMode]);

  const abort = React.useCallback(async () => {
    if (!meetingId) return;
    await apiPost(API.meetingAbort(meetingId));
  }, [meetingId]);

  const stopTurn = React.useCallback(async () => {
    if (!meetingId) return;
    await apiPost(API.meetingStopTurn(meetingId));
  }, [meetingId]);

  const finish = React.useCallback(async () => {
    if (!meetingId) return;
    await apiPost(API.meetingFinish(meetingId));
  }, [meetingId]);

  return { sendTurn, abort, stopTurn, finish };
}
