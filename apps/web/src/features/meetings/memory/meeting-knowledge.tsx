'use client';

import * as React from 'react';
import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import type { KnowledgeBase, MeetingKnowledgeGrant, MeetingKnowledgeRef } from '@wbfm/shared/types';
import { API } from '@/lib/api/endpoints';
import { ApiClientError, apiGet, apiPatch } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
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

function useKnowledgeBases(enabled = true) {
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

function KnowledgeBaseSelect({ value, onChange, bases, disabled, testId = 'meeting-knowledge-base' }: {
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

function NoKnowledgeBase({ failed, loading, loaded, onRetry }: {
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

function isConflict(error: unknown): boolean {
  if (error instanceof ApiClientError) return error.status === 409 || error.code === 'CONFLICT';
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { status?: number; code?: string };
  return candidate.status === 409 || candidate.code === 'CONFLICT';
}

export function MeetingKnowledgeGrantSettings({ meetingId, active }: { meetingId: string; active: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [storedGrant, setStoredGrant] = React.useState<MeetingKnowledgeGrant | null>(null);
  const [grantMeetingId, setGrantMeetingId] = React.useState<string | null>(null);
  const grant = grantMeetingId === meetingId ? storedGrant : null;
  const [baseId, setBaseId] = React.useState('');
  const meetingIdRef = React.useRef(meetingId);
  meetingIdRef.current = meetingId;
  const epochRef = React.useRef(0);
  const loadVersion = React.useRef(0);
  const [loading, setLoading] = React.useState(true);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [conflict, setConflict] = React.useState(false);
  const [needBase, setNeedBase] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const bases = useKnowledgeBases(Boolean(grant));

  const applyGrant = React.useCallback((forMeeting: string, epoch: number, next: MeetingKnowledgeGrant) => {
    if (meetingIdRef.current !== forMeeting || epochRef.current !== epoch) return false;
    setStoredGrant(next);
    setGrantMeetingId(forMeeting);
    setBaseId(next.knowledgeBaseId ?? '');
    return true;
  }, []);
  const loadGrant = React.useCallback(async (silent = false) => {
    const forMeeting = meetingId;
    const epoch = epochRef.current;
    const version = ++loadVersion.current;
    if (!silent) { setLoading(true); setLoadFailed(false); }
    try {
      const next = await apiGet<MeetingKnowledgeGrant>(API.meetingKnowledgeGrant(forMeeting));
      if (meetingIdRef.current !== forMeeting || epochRef.current !== epoch || version !== loadVersion.current) return null;
      applyGrant(forMeeting, epoch, next);
      setLoadFailed(false);
      return next;
    } catch (error) {
      if (meetingIdRef.current === forMeeting && epochRef.current === epoch && version === loadVersion.current) setLoadFailed(true);
      throw error;
    } finally {
      if (!silent && meetingIdRef.current === forMeeting && epochRef.current === epoch && version === loadVersion.current) setLoading(false);
    }
  }, [applyGrant, meetingId]);
  React.useEffect(() => {
    epochRef.current += 1;
    setStoredGrant(null); setGrantMeetingId(null); setBaseId('');
    setConflict(false); setNeedBase(false); setBusy(false); setLoadFailed(false);
    void loadGrant().catch(() => { /* loadFailed 已驱动行内重试。 */ });
    return () => { epochRef.current += 1; };
  }, [loadGrant]);

  const update = async (enabled: boolean) => {
    if (!grant || busy) return;
    const forMeeting = meetingId;
    const epoch = epochRef.current;
    const expectedVersion = grant.grantVersion;
    if (enabled && !baseId) { setNeedBase(true); return; }
    setBusy(true);
    setConflict(false);
    setNeedBase(false);
    try {
      const next = await apiPatch<MeetingKnowledgeGrant>(API.meetingKnowledgeGrant(forMeeting), {
        enabled, ...(enabled ? { knowledgeBaseId: baseId } : {}), expectedVersion,
      });
      if (!applyGrant(forMeeting, epoch, next)) return;
      window.dispatchEvent(new CustomEvent('meeting-knowledge-changed'));
      toast.success(t(enabled ? 'meeting.knowledge.saved' : 'meeting.knowledge.revoked'));
    } catch (error) {
      if (meetingIdRef.current !== forMeeting || epochRef.current !== epoch) return;
      if (isConflict(error)) {
        setConflict(true);
        toast.error(t('meeting.knowledge.conflict'));
        try { await loadGrant(true); } catch { /* 保留冲突提示，可稍后重试。 */ }
      } else toast.error(errorText(error, t, { fallback: 'meeting.knowledge.updateFailed' }));
    } finally {
      if (meetingIdRef.current === forMeeting && epochRef.current === epoch) setBusy(false);
    }
  };

  const availableBases = React.useMemo(() => {
    const currentId = grant?.knowledgeBaseId;
    if (!currentId || bases.bases.some((base) => base.id === currentId)) return bases.bases;
    return [{ id: currentId, name: t('meeting.knowledge.missingBase') } as KnowledgeBase, ...bases.bases];
  }, [grant?.knowledgeBaseId, bases.bases, t]);

  return (
    <section className="min-w-0 space-y-2 rounded-lg border bg-ui-card p-3" data-testid="meeting-knowledge-panel">
      <div className="flex flex-wrap items-center gap-2">
        <BookOpen className="h-4 w-4 text-sky-500" />
        <h3 className="text-sm font-semibold">{t('meeting.knowledge.title')}</h3>
        {grant && <span className="text-[11px] text-muted-foreground" data-testid="meeting-knowledge-status"
          data-enabled={grant.enabled}>{t(grant.enabled ? 'meeting.knowledge.enabled' : 'meeting.knowledge.disabled')}</span>}
      </div>
      {loading && <p className="text-xs text-muted-foreground">{t('meeting.knowledge.loading')}</p>}
      {!loading && loadFailed && (
        <p className="text-xs text-amber-600" data-testid="meeting-knowledge-load-error">
          {t('meeting.knowledge.loadFailed')}
          <button type="button" className="ml-2 underline" onClick={() => void loadGrant().catch(() => { /* 保留行内错误与重试入口。 */ })}>
            {t('meeting.knowledge.retry')}
          </button>
        </p>
      )}
      {grant && (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <KnowledgeBaseSelect value={baseId} bases={availableBases} disabled={!active || busy}
              onChange={(id) => { setBaseId(id); setNeedBase(false); }} />
            {active && <>
              <Button size="sm" variant="outline" disabled={busy ||
                (grant.enabled && baseId === grant.knowledgeBaseId)} data-testid="meeting-knowledge-save"
                onClick={() => void update(true)}>
                {t(grant.enabled ? 'meeting.knowledge.change' : 'meeting.knowledge.enableAction')}
              </Button>
              {grant.enabled && <Button size="sm" variant="ghost" disabled={busy}
                data-testid="meeting-knowledge-revoke" onClick={() => void update(false)}>
                {t('meeting.knowledge.revoke')}
              </Button>}
            </>}
          </div>
          {needBase && <p className="text-[11px] text-amber-600" role="alert">{t('meeting.knowledge.needBase')}</p>}
          {conflict && <p className="text-[11px] text-amber-600" role="alert" data-testid="meeting-knowledge-conflict">
            {t('meeting.knowledge.conflict')}
          </p>}
          <p className="text-[11px] text-muted-foreground">{t('meeting.knowledge.allMembersHint')}</p>
          {!active && <p className="text-[11px] text-muted-foreground">{t('meeting.knowledge.readOnly')}</p>}
          {active && bases.bases.length === 0 && <NoKnowledgeBase failed={bases.failed} loading={bases.loading} loaded={bases.loaded}
            onRetry={() => void bases.reload()} />}
          <p className="text-[11px] text-muted-foreground">{t('meeting.knowledge.revokeHint')}</p>
        </>
      )}
    </section>
  );
}
