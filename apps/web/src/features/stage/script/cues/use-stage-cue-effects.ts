'use client';

import * as React from 'react';
import type { StageSlot, StageSlotPlacement } from '@wbfm/shared/schemas';
import type { StageController } from '../../stage-runtime/use-stage-controller';
import type {
  FaceIntentPayload,
  RootMoveIntentPayload,
  SubtitleIntentPayload,
} from '../../session';
import { resolveMovePosition } from '../script-position';

/** U2-1：仅在 session 裁决 accepted 后由 writer 调用，顺序与旧直写一致。 */
export function useStageCueEffects(args: {
  controllerRef: React.MutableRefObject<StageController>;
  lineSeqRef: React.MutableRefObject<number>;
  setIndex: (value: number) => void;
  setCurrent: (value: { slot: StageSlot; text: string } | null) => void;
  setPositions: React.Dispatch<
    React.SetStateAction<Partial<Record<StageSlot, StageSlotPlacement>>>
  >;
}) {
  const { controllerRef, lineSeqRef, setIndex, setCurrent, setPositions } = args;
  const applyExpression = React.useCallback((payload: FaceIntentPayload) => {
    controllerRef.current.applyDirection({
      t: 'expression', slot: payload.slot, tag: payload.tag, intensity: payload.intensity,
    });
  }, [controllerRef]);

  const applySubtitle = React.useCallback((payload: SubtitleIntentPayload) => {
    // focus 与 speaker/speech 是不同通道；只有字幕 claim 被接受后才聚焦。
    if (payload.focus) controllerRef.current.applyDirection({ t: 'focus', slot: payload.slot });
    controllerRef.current.applyDirection({
      t: 'speech', slot: payload.slot, text: payload.text,
      seq: payload.seq, ttlMs: payload.ttlMs,
    });
    lineSeqRef.current = payload.seq + 1;
    setIndex(payload.seq + 1);
    setCurrent({ slot: payload.slot, text: payload.text });
  }, [controllerRef, lineSeqRef, setCurrent, setIndex]);

  const applyRootMove = React.useCallback((payload: RootMoveIntentPayload) => {
    setPositions((prev) => {
      const next = resolveMovePosition(payload.cue, payload.cast, prev, payload.slot);
      return next ? { ...prev, [payload.slot]: next } : prev;
    });
  }, [setPositions]);

  return { applyExpression, applySubtitle, applyRootMove };
}
