'use client';

import * as React from 'react';
import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import type { KnowledgeBase } from '@wbfm/shared/types';
import { API } from '@/lib/api/endpoints';
import { apiGet } from '@/lib/api/client';
import { useI18n } from '@/lib/i18n/use-i18n';

export interface MeetingKnowledgeCreateValue {
  enabled: boolean;
  baseId: string;
  confirmed: boolean;
}
export const EMPTY_MEETING_KNOWLEDGE_CREATE: MeetingKnowledgeCreateValue = {
  enabled: false, baseId: '', confirmed: false,
};

export function meetingKnowledgeCreateIssue(
  value: MeetingKnowledgeCreateValue,
): 'needBase' | 'needConfirm' | null {
  if (!value.enabled || value.baseId) return value.enabled && !value.confirmed ? 'needConfirm' : null;
  return 'needBase';
}

export function useKnowledgeBases(enabled = true) {
  const [bases, setBases] = React.useState<KnowledgeBase[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const reload = React.useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const list = await apiGet<KnowledgeBase[]>(API.knowledgeBases);
      setBases(Array.isArray(list) ? list : []);
      setLoaded(true);
      setFailed(false);
    } catch { setFailed(true); } finally { setLoading(false); }
  }, [enabled]);
  React.useEffect(() => { void reload(); }, [reload]);
  return { bases, loading, loaded, failed, reload };
}

export function KnowledgeBaseSelect({ value, onChange, bases, disabled, testId = 'meeting-knowledge-base' }: {
  value: string;
  onChange: (id: string) => void;
  bases: KnowledgeBase[];
  disabled: boolean;
  testId?: string;
}) {
  const { t } = useI18n();
  return (
    <select
      className="w-full min-w-0 max-w-full rounded-md border bg-ui-control px-2 py-1.5 text-xs sm:w-auto"
      aria-label={t('meeting.knowledge.selectBase')} data-testid={testId}
      value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{t('meeting.knowledge.basePlaceholder')}</option>
      {bases.map((base) => <option key={base.id} value={base.id}>{base.name}</option>)}
    </select>
  );
}

export function NoKnowledgeBase({ failed, loading, loaded, onRetry }: {
  failed: boolean; loading: boolean; loaded: boolean; onRetry: () => void;
}) {
  const { t } = useI18n();
  if (loading || !loaded) return null;
  if (failed) return (
    <p className="text-[11px] text-amber-600" data-testid="meeting-knowledge-bases-failed">
      {t('meeting.knowledge.basesLoadFailed')}
      <button type="button" className="ml-2 underline" onClick={onRetry}>{t('meeting.knowledge.retry')}</button>
    </p>
  );
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="meeting-knowledge-no-bases">
      {t('meeting.knowledge.noBases')}{' '}
      <Link href="/knowledge" className="text-primary underline">{t('meeting.knowledge.goKnowledge')}</Link>
    </p>
  );
}

/** 创建会议时的会议级单库授权；缺省不向后端传知识字段。 */
export function MeetingKnowledgeCreateFields({ value, onChange, showError = false }: {
  value: MeetingKnowledgeCreateValue;
  onChange: (next: MeetingKnowledgeCreateValue) => void;
  showError?: boolean;
}) {
  const { t } = useI18n();
  const bases = useKnowledgeBases(value.enabled);
  const issue = meetingKnowledgeCreateIssue(value);
  return (
    <fieldset className="min-w-0 basis-full space-y-2 rounded-md border p-3" data-testid="meeting-knowledge-create">
      <legend className="flex items-center gap-1 px-1 text-xs font-medium">
        <BookOpen className="h-3.5 w-3.5" />{t('meeting.knowledge.createTitle')}
      </legend>
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5 shrink-0" checked={value.enabled}
          data-testid="meeting-knowledge-enabled"
          onChange={(event) => onChange({ ...value, enabled: event.target.checked,
            confirmed: event.target.checked ? value.confirmed : false })} />
        <span>{t('meeting.knowledge.enable')}</span>
      </label>
      <p className="text-[11px] text-muted-foreground">{t('meeting.knowledge.enableHint')}</p>
      {value.enabled && (
        <div className="min-w-0 space-y-2">
          <KnowledgeBaseSelect value={value.baseId} testId="meeting-knowledge-create-base"
            bases={bases.bases} disabled={false} onChange={(baseId) => onChange({ ...value, baseId })} />
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5 shrink-0" checked={value.confirmed}
              data-testid="meeting-knowledge-confirm"
              onChange={(event) => onChange({ ...value, confirmed: event.target.checked })} />
            <span>{t('meeting.knowledge.confirmAllMembers')}</span>
          </label>
          {showError && issue && (
            <p className="text-[11px] text-amber-600" role="alert" data-testid="meeting-knowledge-create-error">
              {t(`meeting.knowledge.${issue}`)}
            </p>
          )}
          {bases.bases.length === 0 && <NoKnowledgeBase failed={bases.failed} loading={bases.loading} loaded={bases.loaded}
            onRetry={() => void bases.reload()} />}
        </div>
      )}
    </fieldset>
  );
}
