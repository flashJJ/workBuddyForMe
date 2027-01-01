'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { buildInteractionGraph, compileContentPackInteractions } from '@wbfm/shared/schemas';
import { useInteractionIntentCoordinator } from '../interaction/use-intent-coordinator';
import { usePetReunionGreeting } from '../interaction/use-pet-reunion-greeting';
import { usePetInteractionDispatch } from '../interaction/use-pet-interaction-dispatch';
import {
  applyPetPreempt,
  availabilityPreemptSource,
  isVoiceActive,
  type PetPreemptSource,
} from '../interaction/preemption';
import { useInteractionPreemption } from '../interaction/use-preemption';
import { usePetPointerGaze } from '../use-pet-pointer-gaze';
import type { PetStageFoundation } from './use-pet-stage-foundation';
import type { PetStagePerformance } from './use-pet-stage-performance';
import type { PetStageProposalState } from './use-pet-stage-proposal';

interface PetStageInteractionInput {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  showLine: (text: string, durationMs: number) => void;
  clearLocalLine: () => void;
  clearPerformanceLine: () => void;
  voiceResetRevision: number;
  /** approach 会话的用户接管回调（v7.9 Task 5）；由 PetStage 的 approach 接线提供 */
  onApproachUserTakeover: () => void;
}

/**
 * v7.35 M2：从 PetStage 纯搬运外迁的互动接线（交互动画图、意图协调器、久别重逢、
 * 跨源接管、交互分发、抢占、拖拽与点击入口、视线跟随）。hooks 顺序与原内联一致。
 */
export function usePetStageInteraction(
  base: PetStageFoundation,
  perf: PetStagePerformance,
  proposalState: PetStageProposalState,
  {
    t,
    showLine,
    clearLocalLine,
    clearPerformanceLine,
    voiceResetRevision,
    onApproachUserTakeover,
  }: PetStageInteractionInput,
) {
  const {
    modelId, voiceState, relationshipLevel, mood, quiet, sleeping, inDnd,
    controllerRef, petSession, scenePacks, linesEnabled, emotionEnabled,
    dndEnabled, dndStartHour, dndEndHour, settings,
  } = base;
  const { script, executorRef, faceAway, cancelDirectives, markActivity, reportFirstTouch } = perf;
  const { holdRoaming, offerProposal } = proposalState;

  // v2.3：交互动画图 = 用户覆盖条目（排前）+ 内置图（剔除被停用条目）
  const graphOverrides = settings?.interactionGraphOverrides;
  const graphDisabled = settings?.interactionGraphDisabledEntryIds;
  const packInteractions = React.useMemo(
    () => compileContentPackInteractions(scenePacks.interactions ?? []),
    [scenePacks.interactions],
  );
  const interactionGraph = React.useMemo(
    () =>
      buildInteractionGraph(
        [...(graphOverrides ?? []), ...packInteractions.entries],
        graphDisabled,
      ),
    [graphOverrides, graphDisabled, packInteractions.entries],
  );

  const interactionCoordinator = useInteractionIntentCoordinator(modelId, petSession);
  const [dragging, setDragging] = React.useState(false);
  const lastVoiceResetRef = React.useRef(voiceResetRevision);
  if (lastVoiceResetRef.current !== voiceResetRevision) {
    lastVoiceResetRef.current = voiceResetRevision;
    interactionCoordinator.resetVoice();
  }
  // v7.71 U2-1：桌宠打开时由本窗承接久别重逢，经 petSession 的 face/subtitle 通道提交并精确释放
  const reunion = usePetReunionGreeting({
    enabled: linesEnabled && emotionEnabled && !inDnd && !sleeping && voiceState === 'idle' && !script.isPlaying(),
    session: petSession, controllerRef, showLine, clearLine: clearLocalLine, t,
  });
  // 跨源接管统一走同一取消表：脚本、指令、互动 claims、重逢 claims，再清瞬态表现回安全 idle
  const applyTakeover = React.useCallback((source: PetPreemptSource) => {
    onApproachUserTakeover();
    applyPetPreempt(source, {
      script: (reason) => script.cancel(reason),
      directive: (reason, detail) => cancelDirectives(reason, detail),
      interaction: () => interactionCoordinator.cancelActive(),
      reunion: () => reunion.cancel(),
    });
    (controllerRef.current as { clearFlash?: () => void } | null)?.clearFlash?.();
    clearPerformanceLine();
    clearLocalLine();
  }, [onApproachUserTakeover, cancelDirectives, clearLocalLine, clearPerformanceLine, interactionCoordinator, reunion, script, controllerRef]);
  const resolveAndDispatch = usePetInteractionDispatch({
    coordinator: interactionCoordinator,
    executorRef,
    script,
    interactionGraph,
    interactionChains: packInteractions.chains,
    relationshipLevel,
    emotionEnabled,
    linesEnabled,
    mood,
    dndEnabled,
    dndStartHour,
    dndEndHour,
    voiceActive: voiceState !== 'idle',
    sleeping,
    faceAway,
    getHasTapClip: () =>
      Boolean((controllerRef.current as unknown as { tapClip?: unknown } | null)?.tapClip),
    onVoiceStart: () => applyTakeover('voice'),
    onAvailabilityEnter: (source) => applyTakeover(
      availabilityPreemptSource(source, { sleeping, quiet, dnd: inDnd }),
    ),
    onDragBegin: () => applyTakeover('drag'),
    markActivity,
    reportFirstTouch,
  });
  const voiceActive = isVoiceActive(voiceState);
  const onLocalVoiceEdge = React.useCallback((active: boolean) => {
    resolveAndDispatch({ kind: 'system', signal: active ? 'voice-start' : 'voice-end' });
  }, [resolveAndDispatch]);
  const onAvailabilityEdge = React.useCallback((source: 'sleep' | 'quiet' | 'dnd', active: boolean) => {
    resolveAndDispatch({ kind: 'availability', source, active });
  }, [resolveAndDispatch]);
  useInteractionPreemption(
    { voiceActive, sleeping, quiet, dnd: inDnd },
    script.cancel,
    onLocalVoiceEdge,
    voiceResetRevision,
    onAvailabilityEdge,
  );
  const onDragBegin = React.useCallback(() => {
    setDragging(true);
    resolveAndDispatch({ kind: 'drag', region: 'body', phase: 'begin' });
  }, [resolveAndDispatch]);
  const onBodyDragEnd = React.useCallback((phase: 'end' | 'cancel' = 'end') => {
    setDragging(false);
    resolveAndDispatch({ kind: 'drag', region: 'body', phase });
  }, [resolveAndDispatch]);
  const onHeadDragBegin = React.useCallback(() => {
    setDragging(true);
    resolveAndDispatch({ kind: 'drag', region: 'head', phase: 'begin' });
  }, [resolveAndDispatch]);
  const onHeadDragEnd = React.useCallback((phase: 'end' | 'cancel' = 'end') => {
    setDragging(false);
    resolveAndDispatch({ kind: 'drag', region: 'head', phase });
  }, [resolveAndDispatch]);

  const handleHitInteraction = React.useCallback((event: Parameters<typeof resolveAndDispatch>[0]) => {
    holdRoaming();
    resolveAndDispatch(event);
    if (event.kind === 'touch') offerProposal();
  }, [holdRoaming, offerProposal, resolveAndDispatch]);
  // 全域视线跟随 + 指针重新进入窗口的节流久别信号（实现见 use-pet-pointer-gaze）
  usePetPointerGaze({ controllerRef, enabled: linesEnabled && emotionEnabled, onReenter: reunion.poke });

  // v7.68：拖拽中视为用户主动交互硬门禁（不补播观察队列）
  return { onDragBegin, onBodyDragEnd, onHeadDragBegin, onHeadDragEnd, handleHitInteraction, dragging };
}

export type PetStageInteraction = ReturnType<typeof usePetStageInteraction>;
