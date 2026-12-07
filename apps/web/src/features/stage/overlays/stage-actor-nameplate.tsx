import { useI18n } from '@/lib/i18n/use-i18n';
import type { StageCastMember, StageSlot } from '@wbfm/shared/schemas';

interface Props {
  slot: StageSlot;
  member: StageCastMember;
  expression: string;
  actionLabelKey?: string;
  compact?: boolean;
  narrow?: boolean;
}

export function StageActorNameplate({ slot, member, expression, actionLabelKey, compact, narrow }: Props) {
  const { t } = useI18n();
  return (
    <div
      className={`pointer-events-none absolute inset-x-0 flex flex-col items-center gap-0.5 pb-1 text-center ${narrow ? 'bottom-[2vh]' : compact ? 'bottom-[20vh]' : 'bottom-[6vh]'}`}
      data-testid={`stage-nameplate-${slot}`}
    >
      <span className={`max-w-full truncate rounded bg-black/45 px-2 font-semibold tracking-wide text-white ${narrow ? 'text-[11px]' : 'text-sm'}`}>
        {member.displayName}
      </span>
      {!narrow && <span className="rounded bg-black/30 px-1.5 text-[11px] text-white/80">
        {t(`stage.expression.${expression}` as never)}
        {actionLabelKey ? ` · ${t(actionLabelKey as never)}` : ''}
      </span>}
    </div>
  );
}
