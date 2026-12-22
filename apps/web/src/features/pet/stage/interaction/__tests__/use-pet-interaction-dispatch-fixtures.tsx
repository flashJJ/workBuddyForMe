import { renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { vi } from 'vitest';
import type { InteractionEvent } from '@wbfm/shared/schemas';
import { InteractionIntentCoordinator } from '../intent-coordinator';
import {
  usePetInteractionDispatch, type PetInteractionDispatchOptions,
} from '../use-pet-interaction-dispatch';

export const tap: InteractionEvent = { kind: 'touch', region: 'head', gesture: 'tap' };

export function setup(
  playEvent = vi.fn(() => false),
  onVoiceStart = vi.fn(),
  onDragBegin = vi.fn(),
  onAvailabilityEnter = vi.fn(),
  provided?: InteractionIntentCoordinator,
  extra?: Partial<PetInteractionDispatchOptions>,
  wrapper?: typeof StrictMode,
) {
  const coordinator = provided ?? new InteractionIntentCoordinator({
    now: () => 1_000, createId: () => 'event-1',
  });
  const executor = { dispatchAction: vi.fn() };
  const markActivity = vi.fn();
  const reportFirstTouch = vi.fn();
  const options: PetInteractionDispatchOptions = {
    coordinator,
    executorRef: { current: executor as never },
    script: { playEvent } as never,
    interactionGraph: undefined,
    relationshipLevel: 3,
    emotionEnabled: true,
    linesEnabled: true,
    mood: 'normal',
    dndEnabled: false,
    dndStartHour: 23,
    dndEndHour: 6,
    voiceActive: false,
    sleeping: false,
    faceAway: false,
    getHasTapClip: () => true,
    onVoiceStart,
    onAvailabilityEnter,
    onDragBegin,
    markActivity,
    reportFirstTouch,
    ...extra,
  };
  const hook = renderHook((value) => usePetInteractionDispatch(value), {
    initialProps: options,
    ...(wrapper ? { wrapper } : {}),
  });
  return { ...hook, coordinator, executor, playEvent, onVoiceStart, onDragBegin, onAvailabilityEnter, markActivity, reportFirstTouch };
}
