'use client';

import Link from 'next/link';
import type { MeetingKnowledgeGrant, MeetingKnowledgeRef } from '@wbfm/shared/types';
import { useI18n } from '@/lib/i18n/use-i18n';

/** 只呈现文档名与定位；query、正文、turnId、grantVersion 均不进入 UI。 */
export function MeetingKnowledgeRefs({ refs, compact = false, grant = null }: {
  refs?: MeetingKnowledgeRef[]; compact?: boolean; grant?: MeetingKnowledgeGrant | null;
}) {
  const { t } = useI18n();
  if (!refs?.length) return null;
  const shown = refs.slice(0, compact ? 2 : 4);
  return (
    <div className={`mt-1 flex max-w-full flex-wrap gap-1 text-[10px] text-muted-foreground ${compact ? 'min-w-0' : ''}`}
      data-testid="meeting-knowledge-refs" title={t('meeting.knowledge.refsHint')}>
      <span className="rounded bg-black/10 px-1.5 py-0.5 dark:bg-white/10">
        {t('meeting.knowledge.refsCount', { count: refs.length })}
      </span>
      {shown.map((ref) => {
        const section = ref.sectionPath?.filter(Boolean).join(' / ');
        const page = ref.pageNo != null ? t('meeting.knowledge.page', { page: ref.pageNo }) : '';
        const location = [page, section].filter(Boolean).join(' · ');
        const unavailable = ref.available === false;
        const sameGrant = grant?.enabled && grant.knowledgeBaseId
          && ref.grantVersion === grant.grantVersion;
        const href = sameGrant && !unavailable
          ? `/knowledge?kb=${encodeURIComponent(grant.knowledgeBaseId!)}&doc=${encodeURIComponent(ref.documentId)}` : null;
        const body = <>
          <span className="font-medium">{ref.documentName}</span>
          {location && <span className="mt-0.5 block leading-4 opacity-80">{location}</span>}
          {unavailable && <span className="mt-0.5 block">{t('meeting.knowledge.sourceUnavailable')}</span>}
        </>;
        const className = `block max-w-full break-words rounded border-l-2 px-2 py-1 text-left ${unavailable
          ? 'border-amber-400 bg-amber-500/10 text-amber-700 dark:text-amber-400'
          : 'border-sky-400/60 bg-sky-500/5 text-foreground/80'}`;
        return href ? (
          <Link key={`${ref.documentId}:${ref.pageNo ?? ''}:${section ?? ''}`} href={href}
            className={`${className} hover:bg-sky-500/15`} data-testid="meeting-knowledge-source-link"
            title={t('meeting.knowledge.openDocument')}>{body}</Link>
        ) : (
          <span key={`${ref.documentId}:${ref.pageNo ?? ''}:${section ?? ''}`} className={className}
            data-unavailable={unavailable || undefined}>{body}</span>
        );
      })}
      {refs.length > shown.length && <span>+{refs.length - shown.length}</span>}
    </div>
  );
}
