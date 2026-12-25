'use client';

import * as React from 'react';
import type { StageController } from '../stage-runtime/use-stage-controller';
import type { StageVoice } from '../voice/use-stage-voice';
import type { MeetingLiveState } from './meeting-live-state';
import { useMeetingCommands } from './use-meeting-commands';
import { useMeetingVoice } from './use-meeting-voice';
import { MeetingComposer, MeetingControls } from './meeting-controls';
import { MeetingTranscript } from './meeting-transcript';
import type { MeetingMouthState } from './mouth/meeting-mouth';

interface Props {
  meetingId: string;
  meeting: MeetingLiveState & { cast: StageController['cast'] };
  controller: StageController;
  voice: StageVoice;
  sound: boolean;
  visible: boolean;
  onError: (message: string) => void;
  onSoundChange: (enabled: boolean) => void;
  onMouthChange: (mouth: MeetingMouthState) => void;
}

export function MeetingTheaterLayer({ meetingId, meeting, controller, voice, sound, visible, onError, onSoundChange, onMouthChange }: Props) {
  const [draft, setDraft] = React.useState('');
  const [focused, setFocused] = React.useState(false);
  const active = meeting.status === 'active';
  const commands = useMeetingCommands({
    meetingId,
    active,
    serverBusy: meeting.turnBusy,
    idleRevision: meeting.idleRevision,
    calibrationReady: meeting.snapshotReady && !meeting.needsCalibration,
    onError,
  });
  const meetingVoice = useMeetingVoice({
    meetingId,
    enabled: sound && active && meeting.acceptFinalMessages,
    messages: meeting.messages,
    cast: meeting.cast,
    voice,
    showSpeech: controller.showSpeech,
    clearSpeech: controller.clearSpeech,
    onError,
  });
  const mouthMessage = meeting.messages.find((m) => m.seq === meetingVoice.speakingSeq || m.seq === meetingVoice.fallbackSeq);
  const mouthSlot = mouthMessage ? meeting.cast.find((m) => m.refId === mouthMessage.speakerId)?.slot ?? null : null;
  const mouth = React.useMemo<MeetingMouthState>(
    () => ({ slot: mouthSlot, fallback: meetingVoice.fallbackSeq !== null }),
    [mouthSlot, meetingVoice.fallbackSeq],
  );
  const mouthRef = React.useRef('');
  const mouthKey = `${mouth.slot ?? ''}:${mouth.fallback}`;
  React.useEffect(() => {
    if (mouthRef.current === mouthKey) return;
    mouthRef.current = mouthKey;
    onMouthChange(mouth);
  }, [mouthKey, onMouthChange, mouth]);

  const shown = !controller.uiHidden && (visible || focused);

  const submit = () => {
    const content = draft.trim();
    if (!content) return;
    commands.submit(content);
    setDraft('');
  };
  const stopCurrent = async () => {
    meetingVoice.stop();
    controller.clearSpeech();
    await commands.stopTurn();
  };
  const toggleSound = () => {
    if (!sound) voice.unlock();
    else meetingVoice.stop();
    // 切换字幕/口型来源时作废旧模型 speaker，避免等待 TTS 期间继续正弦兜底。
    controller.clearSpeech();
    onSoundChange(!sound);
  };

  return (
    <div
      className={`meeting-theater absolute inset-x-0 bottom-0 z-40 mx-auto w-full max-w-3xl space-y-1.5 p-3 transition-opacity duration-200 ${shown ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
      data-testid="meeting-theater-layer"
      data-busy={meeting.turnBusy}
      data-visible={shown}
      data-wait-reason={commands.waitReason ?? ''}
      data-calibration-ready={String(meeting.snapshotReady && !meeting.needsCalibration)}
      data-idle-barrier={commands.idleBarrier ?? ''}
      data-idle-revision={meeting.idleRevision}
      data-sending={Boolean(commands.sending)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <MeetingTranscript
        messages={meeting.messages}
        delta={meeting.draftDelta}
        recall={meeting.recall}
        queued={commands.queued}
        cast={meeting.cast}
        onRemove={commands.remove}
      />
      <MeetingControls
        active={active}
        mode={meeting.mode}
        cast={meeting.cast}
        sound={sound}
        busy={meeting.turnBusy}
        sending={Boolean(commands.sending)}
        speaking={meetingVoice.speakingSeq !== null}
        stopping={commands.stopping}
        ending={commands.ending}
        calibrationNeeded={!meeting.snapshotReady || meeting.needsCalibration}
        loadError={meeting.loadError}
        meetingId={meetingId}
        onInsertMention={(name) => setDraft((text) => `${text} @${name} `.trimStart())}
        onMode={(mode) => void commands.setMode(mode)}
        onToggleSound={toggleSound}
        onStop={() => void stopCurrent()}
        onFinish={() => void commands.finish()}
      />
      {active && <MeetingComposer draft={draft} onChange={setDraft} onSubmit={submit} />}
      <span className="sr-only" data-testid="meeting-turn-busy">{String(meeting.turnBusy)}</span>
    </div>
  );
}
