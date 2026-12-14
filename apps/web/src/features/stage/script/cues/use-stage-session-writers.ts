'use client';

import * as React from 'react';
import type { PropCue, StageSlot } from '@wbfm/shared/schemas';
import type { StageMotionCue } from '../../theater/stage-motion-cue';
import type { ScriptCast } from '../script-cast';
import {
  runSessionCleanup,
  type AudioIntentPayload,
  type BodyIntentPayload,
  type CameraIntentPayload,
  type FaceIntentPayload,
  type SubtitleIntentPayload,
  type RootMoveIntentPayload,
  type PropIntentPayload,
  type ScaleIntentPayload,
  type SceneIntentPayload,
  type SessionCleanupTargets,
  type SessionWriters,
} from '../../session';
import type { StageScaleCueOptions } from './use-stage-scale-cues';

/**
 * v6.13 M2：舞台的会话写入者。
 *
 * 剧本不再直接改状态/控制器：意图经会话裁决后回到这里执行，
 * 清理三态也由这里转交给 runSessionCleanup。
 */
export interface StageSessionWriterArgs {
  applyMotion: (slot: StageSlot, cue: StageMotionCue) => void;
  applyExpression: (payload: FaceIntentPayload) => void;
  applySubtitle: (payload: SubtitleIntentPayload) => void;
  applyRootMove: (payload: RootMoveIntentPayload) => void;
  applyScene: (slot: StageSlot, scene: string | null) => void;
  applyProp: (cue: PropCue, cast: ScriptCast, label: string) => void;
  applyScale: (slot: StageSlot, to: number, options?: StageScaleCueOptions) => void;
  applyCamera: (preset: CameraIntentPayload['preset'], target: StageSlot | null) => void;
  applyAudio: (sound: string, volume?: number) => void;
  clearBody: () => void;
  targets: SessionCleanupTargets;
}

export function useStageSessionWriters(args: StageSessionWriterArgs): SessionWriters {
  const ref = React.useRef(args);
  ref.current = args;
  return React.useMemo<SessionWriters>(
    () => ({
      body: (intent) => {
        const payload = intent.payload as BodyIntentPayload | undefined;
        if (payload) ref.current.applyMotion(payload.slot, payload.cue);
      },
      face: (intent) => {
        const payload = intent.payload as FaceIntentPayload | undefined;
        if (payload) ref.current.applyExpression(payload);
      },
      subtitle: (intent) => {
        const payload = intent.payload as SubtitleIntentPayload | undefined;
        if (payload) ref.current.applySubtitle(payload);
      },
      'root-local': (intent) => {
        const payload = intent.payload as RootMoveIntentPayload | undefined;
        if (payload) ref.current.applyRootMove(payload);
      },
      scene: (intent) => {
        const payload = intent.payload as SceneIntentPayload | undefined;
        if (payload) ref.current.applyScene(payload.slot, payload.scene);
      },
      prop: (intent) => {
        const payload = intent.payload as PropIntentPayload | undefined;
        if (payload) ref.current.applyProp(payload.cue, payload.cast, payload.label);
      },
      scale: (intent) => {
        const payload = intent.payload as ScaleIntentPayload | undefined;
        if (payload) ref.current.applyScale(payload.slot, payload.to, payload.options);
      },
      camera: (intent) => {
        const payload = intent.payload as CameraIntentPayload | undefined;
        if (payload) ref.current.applyCamera(payload.preset, payload.target);
      },
      audio: (intent) => {
        const payload = intent.payload as AudioIntentPayload | undefined;
        if (payload) ref.current.applyAudio(payload.sound, payload.volume);
      },
      cleanup: (trigger) =>
        runSessionCleanup(trigger, {
          ...ref.current.targets,
          body: { clear: ref.current.clearBody },
        }),
    }),
    [],
  );
}
