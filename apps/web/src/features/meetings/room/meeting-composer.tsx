'use client';

import type { MeetingMode } from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';

interface MeetingComposerProps {
  mode: MeetingMode;
  members: Array<{ id: string; name: string; missing?: boolean }>;
  draft: string;
  onDraftChange: (value: string) => void;
  busy: boolean;
  stopping?: boolean;
  canStop?: boolean;
  onSubmit: () => void;
  onStop?: () => void;
}

/** 会议输入区：manual 提供成员提及辅助，但不替用户决定发言者或自动发送。 */
export function MeetingComposer({
  mode, members, draft, onDraftChange, busy, stopping = false, canStop = false, onSubmit, onStop,
}: MeetingComposerProps) {
  const { t } = useI18n();
  const presentMembers = members.filter((member) => !member.missing);
  // 与服务端 meeting-protocol 相同的终止符，但这里只做提示；最终发言者仍由服务端精确映射。
  const names = new Set<string>();
  for (const match of draft.matchAll(/@([^\s@，。！？!?；;:：、""''（）()【】[\]{},]{1,40})/gu)) {
    const name = match[1]!.trim();
    // 与服务端一致：先保留完整名字，再兼容去掉一个英文句末点。
    names.add(name);
    names.add(name.replace(/\.$/, ''));
  }
  const hasMention = presentMembers.some((member) => names.has(member.name));
  return (
    <div className="space-y-1 rounded-lg border bg-ui-card p-2">
      {mode === 'manual' && (
        <div className="flex flex-wrap items-center gap-1" data-testid="meeting-mention-members">
          <span className="px-1 text-[10px] text-muted-foreground">{t('meeting.room.mentionInsert')}</span>
          {presentMembers.map((member) => (
            <button
              key={member.id}
              type="button"
              className="rounded bg-muted px-2 py-0.5 text-[11px] hover:bg-teal-500/15"
              onClick={() => {
                const mention = `@${member.name} `;
                if (names.has(member.name)) return;
                const separator = draft && !draft.endsWith(' ') ? ' ' : '';
                onDraftChange(`${draft}${separator}${mention}`);
              }}
            >
              {member.name}
            </button>
          ))}
        </div>
      )}
      {mode === 'manual' && draft.trim() && !hasMention && (
        <p className="px-1 text-[11px] text-amber-600" data-testid="meeting-no-mention-hint">
          {t('meeting.room.noMentionHint')}
        </p>
      )}
      <div className="flex items-center gap-2">
        {onStop && (
          <button
            type="button"
            onClick={onStop}
            disabled={!canStop || busy || stopping}
            data-testid="meeting-stop-turn"
            title={t('stage.meeting.stopTurn')}
            className="shrink-0 rounded border border-red-500/40 px-3 py-2 text-xs text-red-600 disabled:opacity-40 dark:text-red-400"
          >
            {stopping ? t('stage.meeting.stopping') : t('stage.meeting.stopTurn')}
          </button>
        )}
        <input
          className="min-w-0 flex-1 rounded border bg-ui-control px-3 py-2 text-sm"
          aria-label="meeting-input"
          data-testid="meeting-input"
          value={draft}
          disabled={busy}
          placeholder={t('meeting.room.inputPlaceholder')}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              onSubmit();
            }
          }}
        />
        <button
          type="button"
          onClick={onSubmit}
          disabled={busy}
          data-testid="meeting-send"
          className="rounded bg-teal-600 px-3 py-2 text-xs text-white disabled:opacity-50"
        >
          {mode === 'all' ? t('meeting.room.everyoneOnce') : mode === 'auto' ? t('meeting.room.chain') : t('meeting.room.send')}
        </button>
      </div>
    </div>
  );
}
