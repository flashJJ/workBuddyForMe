'use client';

import type { MeetingRecallPhase, MeetingStoryRef } from '@wbfm/shared/types';
import { useI18n } from '@/lib/i18n/use-i18n';

/** 只展示保存时的来源标识，不声称已实时复核可用性，也不暴露故事正文。 */
export function MeetingStoryRefs({ refs, compact = false }: {
  refs?: MeetingStoryRef[];
  compact?: boolean;
}) {
  const { t } = useI18n();
  if (!refs?.length) return null;
  const shown = refs.slice(0, compact ? 2 : 8);
  return (
    <div
      className={`mt-1 flex flex-wrap gap-1 text-[10px] text-muted-foreground ${compact ? 'max-w-full' : ''}`}
      data-testid="meeting-story-refs"
      title={t('meeting.memory.storyRefsHint')}
    >
      <span className="rounded bg-black/10 px-1.5 py-0.5 dark:bg-white/10">
        {t('meeting.memory.storyRefsCount', { count: refs.length })}
      </span>
      {shown.map((ref) => (
        <span
          key={`${ref.kind}:${ref.id}`}
          className="max-w-full break-all rounded bg-black/5 px-1.5 py-0.5 dark:bg-white/5"
        >
          {ref.kind === 'review'
            ? t('meeting.memory.storyReviewRef', { week: ref.weekKey ?? ref.id.slice(0, 8) })
            : t('meeting.memory.storyEventRef', { id: ref.id.slice(0, 12) })}
        </span>
      ))}
      {refs.length > shown.length && <span>+{refs.length - shown.length}</span>}
    </div>
  );
}

export function MeetingRecallStatus({ phase }: { phase?: MeetingRecallPhase | null }) {
  const { t } = useI18n();
  if (!phase) return null;
  return (
    <span
      className="mt-1 block text-[10px] text-muted-foreground"
      data-testid="meeting-recall-status"
      data-phase={phase}
      role="status"
    >
      {t(`meeting.memory.recallPhase.${phase}`)}
    </span>
  );
}
