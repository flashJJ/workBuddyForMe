'use client';

import type { SessionReplay } from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';

/**
 * v6.15 M0：导入快照的只读回放视图。
 *
 * 只渲染 `SessionReplay`：逐步列出导入时的裁决（冲突 / 降级），不触碰舞台或 writer。
 */
const ROW = 'text-[10px] leading-4 text-white/70';
const LABEL = 'text-[10px] font-medium text-white/50';

export interface SessionReplayViewProps {
  replay: SessionReplay | null;
}

export function SessionReplayView({ replay }: SessionReplayViewProps) {
  const { t } = useI18n();
  if (!replay) return null;

  return (
    <div className="mt-1 space-y-1 border-t border-white/10 pt-1" data-testid="stage-session-replay">
      <p className={LABEL}>
        {t('stage.script.session.snapshot.title')} ·{' '}
        {t('stage.script.session.snapshot.readonly')}
      </p>
      <p className={ROW} data-testid="stage-session-replay-summary">
        {t('stage.script.session.snapshot.summary', {
          scene: replay.sceneId ?? t('stage.script.session.none'),
          content: replay.contentVersion,
          applied: replay.applied,
          rejected: replay.rejected,
          conflicts: replay.conflicts,
          degraded: replay.degraded,
        })}
      </p>
      <p className={LABEL}>{t('stage.script.session.snapshot.steps')}</p>
      {replay.steps.length === 0 ? (
        <p className={ROW} data-testid="stage-session-replay-empty">
          {t('stage.script.session.snapshot.noSteps')}
        </p>
      ) : (
        <ol className="space-y-0.5" data-testid="stage-session-replay-steps">
          {replay.steps.map((step) => (
            <li key={step.index} className={ROW}>
              {t('stage.script.session.snapshot.step', {
                index: step.index,
                kind: t(
                  step.kind === 'conflict'
                    ? 'stage.script.session.snapshot.conflict'
                    : 'stage.script.session.snapshot.degraded',
                ),
                channel: step.channel,
                owner: step.owner,
                other: step.other ? ` / ${step.other}` : '',
                reason: step.reason,
                at: step.at,
              })}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
