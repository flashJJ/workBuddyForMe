import { useI18n } from '@/lib/i18n/use-i18n';
import type { StageCastMember, StageSlot } from '@wbfm/shared/schemas';

interface Props {
  slot: StageSlot;
  member: StageCastMember;
  expression: string;
  actionLabelKey?: string;
  compact?: boolean;
}

export function StageActorNameplate({ slot, member, expression, actionLabelKey, compact }: Props) {
  const { t } = useI18n();
  return (
    <div
      className={`pointer-events-none absolute inset-x-0 flex flex-col items-center gap-0.5 pb-1 text-center ${compact ? 'bottom-[20vh]' : 'bottom-[6vh]'}`}
      data-testid={`stage-nameplate-${slot}`}
    >
      <span className="rounded bg-black/45 px-2 text-sm font-semibold tracking-wide text-white">
        {member.displayName}
      </span>
      <span className="rounded bg-black/30 px-1.5 text-[11px] text-white/80">
        {t(`stage.expression.${expression}` as never)}
        {actionLabelKey ? ` · ${t(actionLabelKey as never)}` : ''}
      </span>
    </div>
  );
}
