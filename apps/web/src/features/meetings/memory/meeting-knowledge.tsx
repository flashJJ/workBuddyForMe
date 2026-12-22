'use client';

import * as React from 'react';
import { BookOpen } from 'lucide-react';
import type { KnowledgeBase, MeetingKnowledgeGrant } from '@wbfm/shared/types';
import { API } from '@/lib/api/endpoints';
import { ApiClientError, apiGet, apiPatch } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  KnowledgeBaseSelect,
  NoKnowledgeBase,
  useKnowledgeBases,
} from './knowledge/meeting-knowledge-create';

export {
  EMPTY_MEETING_KNOWLEDGE_CREATE,
  MeetingKnowledgeCreateFields,
  meetingKnowledgeCreateIssue,
  type MeetingKnowledgeCreateValue,
} from './knowledge/meeting-knowledge-create';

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
