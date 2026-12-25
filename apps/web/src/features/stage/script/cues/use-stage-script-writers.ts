'use client';

import * as React from 'react';
import type { StageSlot } from '@wbfm/shared/schemas';
import type { StageController } from '../../stage-runtime/use-stage-controller';
import type { StageMotionCue } from '../../theater/stage-motion-cue';
import type { ScriptSoundCue } from '../script-bgm';
import { mergeDegradedCue, type StageDegradedCue } from '../script-motion';
import type { buildScriptCast } from '../script-cast';
import type { useStageDirector } from '../director/use-stage-director';
import type { useStageCueEffects } from './use-stage-cue-effects';
import type { useStageGuests } from './use-stage-guests';
import type { useStageSceneCues } from './use-stage-scene-cues';
import type { useStageScaleCues } from './use-stage-scale-cues';
import { useStageSessionWriters } from './use-stage-session-writers';
import type { useScriptProps } from '../../props';
import type { usePerformanceSession } from '../../session';

export interface StageScriptWritersInput {
  controllerRef: React.MutableRefObject<StageController>;
  cueEffects: ReturnType<typeof useStageCueEffects>;
  sceneCues: ReturnType<typeof useStageSceneCues>;
  scaleCues: ReturnType<typeof useStageScaleCues>;
  guests: ReturnType<typeof useStageGuests>;
  props: ReturnType<typeof useScriptProps>;
  director: ReturnType<typeof useStageDirector>;
  soundSeqRef: React.MutableRefObject<number>;
  setMotionCues: React.Dispatch<React.SetStateAction<Partial<Record<StageSlot, StageMotionCue>>>>;
  setMotionKeys: React.Dispatch<React.SetStateAction<Partial<Record<StageSlot, number>>>>;
  setSoundCue: React.Dispatch<React.SetStateAction<ScriptSoundCue | null>>;
  setPropLabel: React.Dispatch<React.SetStateAction<string | null>>;
}

/** 舞台剧本会话写入器装配（批次 21 从 use-stage-script.ts 外提，守 260 行预警） */
export function useStageScriptWriters(input: StageScriptWritersInput): ReturnType<typeof useStageSessionWriters> {
  const {
    controllerRef,
    cueEffects,
    sceneCues,
    scaleCues,
    guests,
    props,
    director,
    soundSeqRef,
    setMotionCues,
    setMotionKeys,
    setSoundCue,
    setPropLabel,
  } = input;
  const { show: showSceneCue, hide: hideSceneCue } = sceneCues;
  const applyCameraCue = director.applyCameraCue;
  const applyPropCue = props.apply;
  const clearProps = props.clear;
  return useStageSessionWriters({
    applyMotion: React.useCallback((slot: StageSlot, cue: StageMotionCue) => {
      setMotionCues((prev) => ({ ...prev, [slot]: cue }));
      setMotionKeys((prev) => ({ ...prev, [slot]: (prev[slot] ?? 0) + 1 }));
    }, [setMotionCues, setMotionKeys]),
    applyExpression: cueEffects.applyExpression,
    applySubtitle: cueEffects.applySubtitle,
    applyRootMove: cueEffects.applyRootMove,
    applyScene: React.useCallback((slot: StageSlot, sceneId: string | null) => {
      if (sceneId) showSceneCue(slot, sceneId);
      else hideSceneCue(slot);
    }, [showSceneCue, hideSceneCue]),
    applyProp: React.useCallback((cue, castArg, label) => {
      setPropLabel(label);
      applyPropCue(cue, castArg);
    }, [applyPropCue, setPropLabel]),
    applyScale: scaleCues.apply,
    applyCamera: React.useCallback((preset, target) => {
      applyCameraCue(preset, target);
      if (target) controllerRef.current.applyDirection({ t: 'focus', slot: target });
    }, [applyCameraCue, controllerRef]),
    applyAudio: React.useCallback((sound: string, volume?: number) => {
      soundSeqRef.current += 1;
      setSoundCue({ id: sound, volume: volume ?? 0.3, key: soundSeqRef.current });
    }, [setSoundCue, soundSeqRef]),
    clearBody: React.useCallback(() => { setMotionCues({}); setMotionKeys({}); }, [setMotionCues, setMotionKeys]),
    targets: {
      props: { clear: clearProps },
      scenes: { clear: sceneCues.clear },
      scales: { end: scaleCues.end, clear: scaleCues.clear },
      guests: { end: guests.end, reset: guests.reset },
    },
  });
}

export interface GuestFailureDegradationInput {
  failedSlotsKey: string;
  cast: ReturnType<typeof buildScriptCast>;
  session: ReturnType<typeof usePerformanceSession>;
  controllerRef: React.MutableRefObject<StageController>;
  setDegradedCues: React.Dispatch<React.SetStateAction<readonly StageDegradedCue[]>>;
}

/** v6.13 M2：客串模型加载失败 → 记 degraded(guest)，席位保留（台词画外音），模型不渲染 */
export function useGuestFailureDegradation({
  failedSlotsKey,
  cast,
  session,
  controllerRef,
  setDegradedCues,
}: GuestFailureDegradationInput): void {
  React.useEffect(() => {
    const failed = failedSlotsKey
      ? cast.guests.filter((guest) => failedSlotsKey.split('|').includes(guest.slot))
      : [];
    if (failed.length === 0) return;
    controllerRef.current.applyDirection({
      t: 'cast',
      members: cast.members.filter((member) => !failed.some((guest) => guest.slot === member.slot)),
    });
    for (const guest of failed) {
      session.submit({
        id: `guest-failed:${guest.id}`,
        owner: 'script',
        channel: 'cast',
        key: 'cast',
        at: 0,
        degraded: { reason: `guest:${guest.id}` },
      });
      setDegradedCues((prev) => mergeDegradedCue(prev, 'guest', guest.id));
    }
  }, [failedSlotsKey, cast, session, controllerRef, setDegradedCues]);
}
