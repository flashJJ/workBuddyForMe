'use client';

import * as React from 'react';
import {
  relationshipLevelName,
  resolveInteraction,
  touchTriggerKey,
  type ActionChain,
  type InteractionEvent,
  type MotionMood,
} from '@wbfm/shared/schemas';
import { TriggerBus, type ActionExecutor } from '@/features/interaction';
import type { useScriptDirector } from '@/features/avatar';
import { getPetBridge } from '../../pet-bridge';
import type { InteractionIntentCoordinator, InteractionOrigin } from './intent-coordinator';

type ScriptDirectorHandle = ReturnType<typeof useScriptDirector>;

export interface PetInteractionDispatchOptions {
  coordinator: InteractionIntentCoordinator;
  executorRef: React.MutableRefObject<ActionExecutor | null>;
  script: ScriptDirectorHandle;
  interactionGraph: Parameters<typeof resolveInteraction>[2];
  /** v7.71 U6-2：统一内容包声明的 pack.* 动作链 */
  interactionChains?: Readonly<Record<string, ActionChain>>;
  relationshipLevel: number;
  emotionEnabled: boolean;
  linesEnabled: boolean;
  mood: MotionMood;
  dndEnabled: boolean;
  dndStartHour: number;
  dndEndHour: number;
  voiceActive: boolean;
  sleeping: boolean;
  faceAway: boolean;
  getHasTapClip: () => boolean;
  onVoiceStart: () => void;
  onAvailabilityEnter: (source: 'sleep' | 'quiet' | 'dnd') => void;
  onDragBegin: () => void;
  markActivity: () => void;
  reportFirstTouch: () => void;
}

/** 触摸/系统/关系事件的统一入口：本地指针与主窗中继共用 graph、轨迹和共享 session claims。 */
export function usePetInteractionDispatch(
  options: PetInteractionDispatchOptions,
): (event: InteractionEvent, origin?: InteractionOrigin) => void {
  const latest = React.useRef(options);
  latest.current = options;
  const lastTriggerAtRef = React.useRef<Record<string, number>>({});

  const dispatch = React.useCallback((event: InteractionEvent, origin: InteractionOrigin = 'local') => {
    const current = latest.current;
    if (!current.coordinator.shouldProcess(event)) return;
    if (event.kind !== 'drag' && event.kind !== 'availability') current.markActivity();
    if (event.kind === 'touch') current.reportFirstTouch();
    const voiceTakeover = event.kind === 'system' && event.signal === 'voice-start';
    if (voiceTakeover) current.onVoiceStart();
    if (event.kind === 'availability') {
      if (event.active) {
        current.onAvailabilityEnter(event.source);
        current.coordinator.recordTakeover(event, event.source, origin);
      } else {
        current.coordinator.recordLifecycle(event, origin);
      }
      TriggerBus.emit(event);
      return;
    }
    if (event.kind === 'drag') {
      if (event.phase === 'begin') {
        current.onDragBegin();
        current.coordinator.recordTakeover(event, 'drag', origin);
      } else {
        current.coordinator.recordLifecycle(event, origin);
      }
      TriggerBus.emit(event);
      return;
    }
    const hour = new Date().getHours();
    const ctx = {
      hour,
      capabilities: { hasTapClip: current.getHasTapClip(), hasSpringBone: false },
      lastTriggerAt: lastTriggerAtRef.current,
      relationshipLevel: relationshipLevelName(current.relationshipLevel),
      emotionEnabled: current.emotionEnabled,
      mood: current.mood,
      doNotDisturb: {
        enabled: current.dndEnabled,
        startHour: current.dndStartHour,
        endHour: current.dndEndHour,
      },
    };
    if (event.kind === 'touch') {
      lastTriggerAtRef.current = {
        ...lastTriggerAtRef.current,
        [touchTriggerKey(event.region, event.gesture)]: Date.now(),
      };
    }
    const scriptContext = {
      hour,
      relationshipLevel: ctx.relationshipLevel,
      mood: current.mood,
      emotionEnabled: current.emotionEnabled,
      linesEnabled: current.linesEnabled,
      doNotDisturb: ctx.doNotDisturb,
      busy: current.voiceActive,
      sleeping: current.sleeping,
      faceAway: current.faceAway,
    };
    if (current.script.playEvent(event, scriptContext)) {
      current.coordinator.recordDirector(event, voiceTakeover ? 'voice' : undefined, origin);
      TriggerBus.emit(event);
      return;
    }
    const chain = resolveInteraction(
      event,
      ctx,
      current.interactionGraph,
      current.interactionChains,
    );
    if (chain) {
      current.coordinator.dispatch(
        event,
        chain.actions,
        (action) => current.executorRef.current?.dispatchAction(action),
        chain.priority,
        voiceTakeover ? 'voice' : undefined,
        origin,
      );
    } else {
      current.coordinator.dispatch(
        event, [], () => undefined, 'normal', voiceTakeover ? 'voice' : undefined, origin,
      );
    }
    TriggerBus.emit(event);
  }, []);

  const dispatchRef = React.useRef(dispatch);
  dispatchRef.current = dispatch;
  React.useEffect(() => {
    const bridge = getPetBridge();
    if (!bridge) return;
    return bridge.onPerformance((message) => {
      if (message.kind === 'interaction') dispatchRef.current(message.event, 'relay');
    });
  }, []);

  return dispatch;
}
