'use client';

import * as React from 'react';
import { Brain, RefreshCw } from 'lucide-react';
import type { Assistant } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useMeetingMemory } from './use-meeting-memory';
import type { MeetingMemoryConfirmationResult } from '@wbfm/shared/types';
import { MeetingMemoryCandidateRow } from './meeting-memory-candidate-row';
import { MeetingMemorySettingsFields } from './meeting-memory-settings';

function confirmationVars(result: MeetingMemoryConfirmationResult) {
  return {
    created: result.created, updated: result.updated,
    superseded: result.superseded, skipped: result.skipped,
  };
}

export function MeetingMemoryPanel({
  meetingId,
  members,
  assistants,
  active,
}: {
  meetingId: string;
  members: Array<{ id: string; name: string; missing?: boolean }>;
  assistants: Assistant[];
  active: boolean;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const memory = useMeetingMemory(meetingId);
  const [busy, setBusy] = React.useState(false);
  const [requestId, setRequestId] = React.useState('');
  const [result, setResult] = React.useState<string | null>(null);

  const run = async (action: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    try {
      await action();
      if (success) toast.success(success);
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'meeting.memory.failed' }));
      await memory.reload();
    } finally {
      setBusy(false);
    }
  };

  if (memory.loading || !memory.settings || !memory.view) {
    return <p className="text-xs text-muted-foreground">{t('meeting.memory.loading')}</p>;
  }

  const ready = memory.view.candidates.filter((candidate) => candidate.status === 'ready');
  const selected = ready.filter((candidate) => candidate.selected);

  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-3" data-testid="meeting-memory-panel">
      <div className="flex flex-wrap items-center gap-2">
        <Brain className="h-4 w-4 text-teal-500" />
        <h3 className="text-sm font-semibold">{t('meeting.memory.title')}</h3>
        <span className="text-[11px] text-muted-foreground">
          {t('meeting.memory.counts', memory.view.counts)}
        </span>
        {!active && (
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            disabled={busy}
            onClick={() => void run(() => memory.generate(true))}
          >
            <RefreshCw className="mr-1 h-3.5 w-3.5" />
            {t('meeting.memory.regenerate')}
          </Button>
        )}
      </div>

      <MeetingMemorySettingsFields
        value={memory.settings}
        assistants={members
          .map((member) => assistants.find((assistant) => assistant.id === member.id))
          .filter((assistant): assistant is Assistant => Boolean(assistant))}
        readOnly={!active || busy}
        captureLocked={memory.view.batch !== null || busy}
        onChange={(next) => void run(() => memory.updateSettings(next))}
      />

      {memory.view.batch?.status === 'generating' && (
        <p className="text-xs text-muted-foreground">{t('meeting.memory.generating')}</p>
      )}
      {memory.view.batch?.status === 'failed' && (
        <p className="text-xs text-amber-600" data-testid="meeting-memory-generate-error">
          {t('meeting.memory.generateFailed')}
          {memory.view.batch.error ? `：${memory.view.batch.error}` : ''}
        </p>
      )}

      {!active && memory.view.candidates.length === 0 && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => memory.generate())}>
          {t('meeting.memory.generate')}
        </Button>
      )}

      <div className="space-y-2">
        {memory.view.candidates.map((candidate) => (
          <MeetingMemoryCandidateRow
            key={candidate.id}
            candidate={candidate}
            members={members}
            assistants={assistants}
            busy={busy}
            onEdit={(patch) => run(() => memory.edit(candidate, patch))}
            onDiscard={() => run(() => memory.discard(candidate))}
          />
        ))}
      </div>

      {!active && ready.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t pt-2">
          <span className="text-xs text-muted-foreground">
            {t('meeting.memory.selectedCount', { count: selected.length })}
          </span>
          <Button
            size="sm"
            disabled={busy || selected.length === 0}
            data-testid="meeting-memory-confirm"
            onClick={() => {
              const key = requestId || `confirm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
              setRequestId(key);
              void run(async () => {
                const response = await memory.confirm(selected, key);
                const counts = confirmationVars(response);
                setResult(t('meeting.memory.confirmResult', counts));
                if (response.failures.length > 0) {
                  setResult(t('meeting.memory.partialFailed', { ...counts, failures: response.failures.length }));
                }
              });
            }}
          >
            {t('meeting.memory.confirm')}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => memory.reload())}>
            {t('meeting.memory.refresh')}
          </Button>
        </div>
      )}
      {result && <p className="text-xs text-muted-foreground" data-testid="meeting-memory-result">{result}</p>}
    </section>
  );
}
