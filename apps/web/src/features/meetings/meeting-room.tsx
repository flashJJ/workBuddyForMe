'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, MonitorPlay, OctagonX, Square, Users } from 'lucide-react';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useToast } from '@/components/common/toast';
import { getStageBridge } from '@/features/stage/bridge';
import type { MeetingMode } from '@wbfm/shared/schemas';
import type { Assistant } from '@wbfm/shared/types';
import { API } from '@/lib/api/endpoints';
import { apiGet } from '@/lib/api/client';
import { useMeetingRoom } from './use-meeting-room';
import { MODE_LABEL_KEY, STATUS_KEY } from './meeting-keys';
import { MeetingConclusionPanel } from './meeting-conclusion-panel';
import { MeetingComposer } from './room/meeting-composer';
import { MeetingTurnInterruptedNotice } from './room/meeting-turn-notice';
import { MeetingStreamStatus } from './room/meeting-stream-status';
import { MeetingMemoryPanel } from './memory/meeting-memory-panel';
import { MeetingKnowledgeGrantSettings, useMeetingKnowledgeBaseId } from './memory';
import { MeetingRoomTranscript } from './room/meeting-room-transcript';
import { RunGraphLauncher } from '@/features/run-graph';
import { PageBody } from '@/components/layout/page-header';

/** 在舞台观看（Electron 舞台窗；裸浏览器新标签） */
function watchOnStage(meetingId: string): void {
  const bridge = getStageBridge();
  if (bridge) {
    void bridge.openMeeting(meetingId);
    return;
  }
  window.open(`/stage?meeting=${encodeURIComponent(meetingId)}`, '_blank', 'noopener,noreferrer');
}

const MODE_ORDER: MeetingMode[] = ['manual', 'all', 'auto'];

export function MeetingRoom({ meetingId, sourceHighlight = null }: {
  meetingId: string;
  sourceHighlight?: { memoryId: string; seq: number | null } | null;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { state, sendTurn, setMode, abort, stopTurn, finish } = useMeetingRoom(meetingId);
  const [draft, setDraft] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [stopping, setStopping] = React.useState(false);
  const [assistants, setAssistants] = React.useState<Assistant[]>([]);
  const transcriptRef = React.useRef<HTMLDivElement>(null);
  const knowledgeGrant = useMeetingKnowledgeBaseId(meetingId);

  React.useEffect(() => {
    void apiGet<Assistant[]>(API.assistants).then(setAssistants).catch(() => {
      // 助手名单仅用于记忆开关提示与接收者编辑；加载失败时退回成员名，不阻断会议。
    });
  }, []);

  const { meeting, members, messages, speaking, recall, loading, snapshotReady } = state;
  const active = meeting?.status === 'active';

  React.useEffect(() => {
    if (sourceHighlight?.seq) return;
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight });
  }, [messages.length, speaking?.text, sourceHighlight?.seq]);

  React.useEffect(() => {
    const seq = sourceHighlight?.seq;
    if (!seq || !messages.some((message) => message.seq === seq)) return;
    const frame = requestAnimationFrame(() => {
      const node = transcriptRef.current?.querySelector(`[data-seq="${seq}"]`);
      node?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [messages, sourceHighlight?.seq]);

  const submit = async (mode: MeetingMode) => {
    const content = draft.trim();
    if (!content) {
      toast.error(t('meeting.create.needTopic'));
      return;
    }
    if (!snapshotReady || busy) return;
    setBusy(true);
    try {
      const result = await sendTurn(content, mode);
      if (result?.interrupted) {
        toast.info(t('meeting.room.turnInterrupted'));
        return;
      }
      setDraft('');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('errors.UNKNOWN_ERROR'));
    } finally {
      setBusy(false);
    }
  };

  const stopCurrentTurn = async () => {
    if (stopping || busy) return;
    setStopping(true);
    try {
      await stopTurn();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('errors.UNKNOWN_ERROR'));
    } finally {
      setStopping(false);
    }
  };

  if (loading) {
    return <PageBody><div className="text-sm text-muted-foreground">Loading…</div></PageBody>;
  }
  if (!meeting) {
    return (
      <PageBody className="text-sm">
        <Link href="/meetings" className="text-teal-600 hover:underline dark:text-teal-400">
          {t('meeting.room.back')}
        </Link>
      </PageBody>
    );
  }

  return (
    <PageBody className="h-full" data-testid="meeting-room-scroll">
    <div className="flex h-full min-h-0 flex-col gap-3" data-testid="meeting-room">
      {/* 头部：议题/状态/控制 */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-ui-card p-3">
        <Link
          href="/meetings"
          className="rounded p-1 text-muted-foreground hover:bg-accent"
          aria-label={t('meeting.room.back')}
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <Users className="h-4 w-4 text-teal-500" />
        <span className="min-w-0 max-w-md truncate text-sm font-semibold">{meeting.topic}</span>
        <span
          className="rounded-full px-2 py-0.5 text-[10px]"
          data-testid="meeting-status-badge"
          data-status={meeting.status}
          style={{
            background:
              meeting.status === 'active' ? 'rgba(20,184,166,.12)' : 'rgba(120,120,120,.15)',
          }}
        >
          {t(STATUS_KEY[meeting.status])}
          {meeting.mode === 'auto' ? ` · ${t('meeting.room.autoRound', { used: meeting.autoRounds, max: 8 })}` : ''}
        </span>
        {active && <MeetingStreamStatus state={state.connection} />}
        <div className="ml-auto flex w-full flex-wrap items-center gap-1 lg:w-auto">
          <div className="flex shrink-0 overflow-hidden rounded border bg-ui-control" role="group" aria-label="schedule">
            {MODE_ORDER.map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={!active}
                data-testid={`meeting-mode-${mode}`}
                data-active={meeting.mode === mode}
                onClick={() => void setMode(mode)}
                className={`whitespace-nowrap px-2 py-1 text-[11px] disabled:opacity-50 ${
                  meeting.mode === mode ? 'bg-teal-500/15 text-teal-600 dark:text-teal-400' : ''
                }`}
                title={t(MODE_LABEL_KEY[mode])}
              >
                {t(MODE_LABEL_KEY[mode])}
              </button>
            ))}
          </div>
          <RunGraphLauncher kind="meeting" id={meetingId} />
          <button
            type="button"
            onClick={() => watchOnStage(meetingId)}
            data-testid="meeting-watch-stage"
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-teal-500/40 px-2 py-1 text-[11px] text-teal-600 hover:bg-teal-500/10 disabled:opacity-50 dark:text-teal-400"
            disabled={!active}
          >
            <MonitorPlay className="h-3.5 w-3.5" />
            {t('meeting.room.watch')}
          </button>
          <button
            type="button"
            onClick={() => void abort()}
            disabled={!active || busy}
            data-testid="meeting-abort"
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-red-500/40 px-2 py-1 text-[11px] text-red-600 hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
          >
            <OctagonX className="h-3.5 w-3.5" />
            {t('meeting.room.abort')}
          </button>
          <button type="button" onClick={() => void finish()} disabled={!active || busy} data-testid="meeting-finish"
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 py-1 text-[11px] disabled:opacity-50">
            <Square className="h-3.5 w-3.5" />{t('meeting.room.finish')}
          </button>
        </div>
      </div>

      <div className="flex min-h-[18rem] flex-1 gap-3">
        {/* 成员席：窄屏由消息姓名与顶部状态替代，避免挤占对话宽度 */}
        <aside className="hidden w-48 shrink-0 overflow-y-auto rounded-lg border bg-ui-card p-3 lg:block">
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t('meeting.room.members')}</p>
          <ul className="space-y-1" data-testid="meeting-members">
            {members.map((member) => (
              <li
                key={member.id}
                className={`truncate rounded px-2 py-1 text-xs ${
                  speaking?.speakerId === member.id ? 'bg-teal-500/15 font-medium' : ''
                } ${member.missing ? 'text-muted-foreground line-through' : ''}`}
                data-speaker={member.id}
              >
                {member.missing ? `${member.name} ${t('meeting.room.missingMember')}` : member.name}
              </li>
            ))}
          </ul>
        </aside>

        <MeetingRoomTranscript messages={messages} members={members} speaking={speaking} recall={recall}
          sourceHighlight={sourceHighlight} transcriptRef={transcriptRef} knowledgeGrant={knowledgeGrant} />
      </div>

      {active && state.turn?.state === 'stopped' && !state.turn.active && !speaking && (
        <div role="status" data-testid="meeting-turn-stopped"
          className="rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {t('meeting.room.turnStopped')}
        </div>
      )}
      {active && state.turn?.state === 'interrupted' && <MeetingTurnInterruptedNotice />}

      <MeetingKnowledgeGrantSettings meetingId={meetingId} active={active} />

      <MeetingMemoryPanel
        meetingId={meetingId}
        members={members}
        assistants={assistants}
        active={active}
      />

      {meeting.status === 'finished' && (
        <MeetingConclusionPanel meetingId={meetingId} members={members} />
      )}

      {/* 输入区：manual @ 点名；all/auto 一键触发整轮 */}
      {active && (
        <MeetingComposer
          mode={meeting.mode}
          members={members}
          draft={draft}
          onDraftChange={setDraft}
          busy={busy}
          stopping={stopping}
          canStop={Boolean(state.turn?.active || speaking || recall)}
          onStop={() => void stopCurrentTurn()}
          onSubmit={() => void submit(meeting.mode)}
        />
      )}
    </div>
    </PageBody>
  );
}
