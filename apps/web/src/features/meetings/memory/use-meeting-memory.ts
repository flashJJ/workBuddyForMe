'use client';

import * as React from 'react';
import type {
  MeetingMemoryCandidate,
  MeetingMemoryCandidateView,
  MeetingMemoryConfirmationResult,
  MeetingMemorySettings,
} from '@wbfm/shared/types';
import { API } from '@/lib/api/endpoints';
import { apiGet, apiPatch, apiPost, apiSend } from '@/lib/api/client';

export function useMeetingMemory(meetingId: string) {
  const [settings, setSettings] = React.useState<MeetingMemorySettings | null>(null);
  const [view, setView] = React.useState<MeetingMemoryCandidateView | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);
  const meetingIdRef = React.useRef(meetingId);
  meetingIdRef.current = meetingId;
  const loadSeqRef = React.useRef(0);
  const updateSeqRef = React.useRef(0);
  const isCurrent = React.useCallback((id: string) => meetingIdRef.current === id, []);

  const reload = React.useCallback(async () => {
    if (!isCurrent(meetingId)) return;
    const seq = ++loadSeqRef.current;
    setError(null);
    try {
      const [nextSettings, nextView] = await Promise.all([
        apiGet<MeetingMemorySettings>(API.meetingMemorySettings(meetingId)),
        apiGet<MeetingMemoryCandidateView>(API.meetingMemoryCandidates(meetingId)),
      ]);
      if (!isCurrent(meetingId) || seq !== loadSeqRef.current) return;
      setSettings(nextSettings);
      setView(nextView);
    } catch (cause) {
      if (isCurrent(meetingId) && seq === loadSeqRef.current) setError(cause);
    } finally {
      if (isCurrent(meetingId) && seq === loadSeqRef.current) setLoading(false);
    }
  }, [isCurrent, meetingId]);

  React.useEffect(() => {
    setSettings(null);
    setView(null);
    setError(null);
    setLoading(true);
    updateSeqRef.current += 1;
    void reload();
  }, [reload]);

  return {
    settings,
    view,
    loading,
    error,
    reload,
    async updateSettings(patch: {
      readEnabled?: boolean; captureEnabled?: boolean; storyRecallEnabled?: boolean;
    }) {
      if (!isCurrent(meetingId)) return;
      const seq = ++updateSeqRef.current;
      const next = await apiPatch<MeetingMemorySettings>(API.meetingMemorySettings(meetingId), patch);
      if (isCurrent(meetingId) && seq === updateSeqRef.current) setSettings(next);
    },
    async generate(force = false) {
      const next = await apiPost<MeetingMemoryCandidateView>(
        API.meetingMemoryCandidates(meetingId), { force },
      );
      setView(next);
      return next;
    },
    async edit(candidate: MeetingMemoryCandidate, patch: {
      content?: string; selected?: boolean; recipientIds?: string[];
    }) {
      const next = await apiPatch<MeetingMemoryCandidate>(
        API.meetingMemoryCandidate(meetingId, candidate.id),
        { ...patch, editVersion: candidate.editVersion },
      );
      await reload();
      return next;
    },
    async discard(candidate: MeetingMemoryCandidate) {
      await apiSend('DELETE', API.meetingMemoryCandidate(meetingId, candidate.id), {
        editVersion: candidate.editVersion,
      });
      await reload();
    },
    async confirm(candidates: MeetingMemoryCandidate[], requestId: string) {
      const result = await apiPost<MeetingMemoryConfirmationResult>(
        API.meetingMemoryConfirm(meetingId),
        {
          requestId,
          candidates: candidates.map((candidate) => ({
            candidateId: candidate.id, editVersion: candidate.editVersion,
          })),
        },
      );
      await reload();
      return result;
    },
  };
}
