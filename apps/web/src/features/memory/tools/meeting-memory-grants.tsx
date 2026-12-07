'use client';

import * as React from 'react';
import Link from 'next/link';
import type { MeetingMemoryGrant, MeetingMemorySourceView, Memory } from '@wbfm/shared/types';
import { API } from '@/lib/api/endpoints';
import { apiGet, apiPut } from '@/lib/api/client';
import { useI18n } from '@/lib/i18n/use-i18n';

interface MeetingGrantsView {
  sources: MeetingMemorySourceView[];
  grants: MeetingMemoryGrant[];
}

export function MeetingMemoryGrants({
  memory,
  assistantNames,
}: {
  memory: Memory;
  assistantNames: Map<string, string>;
}) {
  const memoryId = memory.id;
  const { t } = useI18n();
  const [data, setData] = React.useState<MeetingGrantsView | null>(null);
  const [error, setError] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const isShared = memory.scope === 'meeting';

  const reload = React.useCallback(async () => {
    try {
      setData(await apiGet<MeetingGrantsView>(API.memoryMeetingGrants(memoryId)));
    } catch {
      setError(true);
    }
  }, [memoryId]);

  React.useEffect(() => { void reload(); }, [reload]);
  if (error) return <span className="text-[11px] text-amber-600">{t('meeting.memory.grantsLoadFailed')}</span>;
  if (!data) return null;
  const availableSource = data.sources.find((source) => source.meetingAvailable);
  const meetingId = availableSource?.meetingId;
  const messageSeq = availableSource?.missingEvidenceCount === 0
    ? availableSource.evidence.find((item) => item.type === 'meeting_message' && item.seq)?.seq
    : undefined;
  const sourceParams = new URLSearchParams({ memory: memoryId });
  if (messageSeq) sourceParams.set('message', String(messageSeq));
  const meetingHref = meetingId ? `/meetings/${meetingId}?${sourceParams}` : null;
  const unavailable = data.sources.some((source) =>
    !source.meetingAvailable || source.missingEvidenceCount > 0,
  );

  const revoke = async (assistantId: string) => {
    const next = data.grants.filter((grant) => grant.assistantId !== assistantId).map((grant) => grant.assistantId);
    if (next.length === 0) return;
    setBusy(true);
    try {
      await apiPut(API.memoryMeetingGrants(memoryId), { assistantIds: next });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px]" data-testid="memory-meeting-source">
      <span className="rounded bg-teal-500/10 px-1.5 py-0.5 text-teal-700 dark:text-teal-300">
        {t(isShared ? 'meeting.memory.meetingSource' : 'meeting.memory.privateSource')}
      </span>
      {meetingHref && (
        <Link className="text-teal-600 hover:underline" href={meetingHref}>
          {t('meeting.memory.openMeeting')}
        </Link>
      )}
      <span className="text-muted-foreground">
        {isShared
          ? t('meeting.memory.grantCount', { count: data.grants.length })
          : t('meeting.memory.privateRecipient', {
              name: assistantNames.get(memory.assistantId ?? '') ?? memory.assistantId ?? '',
            })}
      </span>
      {isShared && data.grants.map((grant) => (
        <span key={grant.assistantId} className="flex items-center gap-1 rounded border px-1.5 py-0.5">
          {assistantNames.get(grant.assistantId) ?? grant.assistantId}
          <button
            type="button"
            className="text-muted-foreground hover:text-red-600 disabled:opacity-40"
            disabled={busy || data.grants.length <= 1}
            title={t('meeting.memory.revoke')}
            onClick={() => void revoke(grant.assistantId)}
          >
            ×
          </button>
        </span>
      ))}
      {unavailable && (
        <span className="text-amber-600" data-testid="memory-meeting-source-unavailable">
          {t('meeting.memory.sourceUnavailable')}
        </span>
      )}
      {data.sources.length > 1 && (
        <span className="text-muted-foreground">{t('meeting.memory.sourceCount', { count: data.sources.length } as never)}</span>
      )}
    </div>
  );
}
