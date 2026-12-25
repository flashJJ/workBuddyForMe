'use client';

import * as React from 'react';
import { StageDialogBox } from '../stage-view/stage-dialog-box';
import { StageTheaterOverlay } from '../theater/stage-share-card';
import { ScriptStageLayer } from '../script';
import { MeetingTheaterLayer } from '../meeting/meeting-theater-layer';
import type { MeetingMouthState } from '../meeting/mouth/meeting-mouth';
import type { StageController } from '../stage-runtime/use-stage-controller';
import type { StageVoice } from '../voice/use-stage-voice';
import type { MeetingLiveState } from '../meeting/meeting-live-state';
import type { useStageTheater } from '../theater/use-stage-theater';
import type { useStageScript } from '../script';
import type { TheaterEpisode } from '../theater/episodes/types';

interface Props {
  mode: string;
  controller: StageController;
  episode: TheaterEpisode;
  actTitle: string | undefined;
  theater: ReturnType<typeof useStageTheater>;
  script: ReturnType<typeof useStageScript>;
  scriptLoading: boolean;
  exitStage: () => void;
  meetingId: string | null;
  meeting: MeetingLiveState & { cast: StageController['cast'] };
  voice: StageVoice;
  showChrome: boolean;
  dialog: { speakerName: string; text: string; active: boolean };
  shareOpen: boolean;
  setShareOpen: (value: boolean) => void;
  onError: (message: string) => void;
  onScreenshot: () => void;
  meetingSound: boolean;
  onMeetingSoundChange: (enabled: boolean) => void;
  onMeetingMouthChange: (mouth: MeetingMouthState) => void;
}

/** 舞台对话框与各模式覆盖层；根组件只负责组合。 */
export function StageOverlays(props: Props) {
  const c = props.controller;
  return (
    <>
      <StageDialogBox
        speakerName={props.dialog.speakerName}
        text={props.dialog.text}
        visible={c.payload.showDialog && !c.uiHidden && props.dialog.active}
      />
      {props.mode === 'theater' && (
        <StageTheaterOverlay
          episode={props.episode}
          index={props.theater.index}
          total={props.theater.total}
          actTitle={props.actTitle}
          line={props.theater.current}
          uiHidden={c.uiHidden}
          shareOpen={props.shareOpen}
          ready={props.theater.ready}
          readyCount={props.theater.readyCount}
          readyTotal={props.theater.readyTotal}
          bgmMuted={props.theater.bgmMuted}
          audioBlocked={props.theater.audioBlocked}
          onToggleBgm={props.theater.toggleBgm}
          onSave={props.onScreenshot}
          onClose={() => props.setShareOpen(false)}
        />
      )}
      {props.mode === 'script' && (
        <ScriptStageLayer
          player={props.script}
          loading={props.scriptLoading}
          onToggle={props.script.toggle}
          onRestart={props.script.restart}
          onExit={props.exitStage}
        />
      )}
      {props.mode === 'meeting' && props.meetingId && (
        <MeetingTheaterLayer
          meetingId={props.meetingId}
          meeting={props.meeting}
          controller={c}
          voice={props.voice}
          sound={props.meetingSound}
          visible={props.showChrome}
          onError={props.onError}
          onSoundChange={props.onMeetingSoundChange}
          onMouthChange={props.onMeetingMouthChange}
        />
      )}
    </>
  );
}
