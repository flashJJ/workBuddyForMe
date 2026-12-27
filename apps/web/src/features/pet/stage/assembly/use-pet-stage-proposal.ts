'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { openPetChatWindow } from '../../pet-bridge';
import { reportProposalDecision, usePetLifeContext, usePetProposal, usePetProposalActions } from '../proposal';
import { usePetRoamingHold } from '../roaming/use-pet-roaming-hold';
import type { PetStageFoundation } from './use-pet-stage-foundation';
import type { PetStagePerformance } from './use-pet-stage-performance';

interface PetStageProposalInput {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  showLine: (text: string, durationMs: number) => void;
  /** v7.67 M4：观察建议（只读征询卡；无建议/无场景时为空） */
  observationSuggestion?: { summary: string; suggestionText: string } | null;
}

/**
 * v7.35 M2：从 PetStage 纯搬运外迁的交互征询接线（可演场次挑选、动作执行器、
 * 生活上下文、提案状态与漫游保持）。行为与原内联一致。
 */
export function usePetStageProposal(
  base: PetStageFoundation,
  perf: PetStagePerformance,
  { t, showLine, observationSuggestion }: PetStageProposalInput,
) {
  const {
    modelId, voiceState, relationshipLevel, mood, settings, quiet, sleeping, inDnd,
    controllerRef, bridge, scriptReady, generated, linesEnabled, voiceSettings,
  } = base;
  const { script, generateScript } = perf;

  // v7.12：点击/触碰交互网关——instant 微反应后按候选弹出第一人称征询，同意才执行
  const playableScene = React.useMemo(
    () => generated.scenes.find((scene) => scene.id.startsWith('gen.') && !scene.showType) ?? null,
    [generated.scenes],
  );
  const executeProposal = usePetProposalActions({
    t,
    showLine,
    playScene: script.playScene,
    improvise: generateScript,
    requestRoamingNow: () => bridge?.requestRoamingNow?.() ?? Promise.resolve(false),
    openTheater: () => { bridge?.openTheater?.(); },
    inviteChat: () => openPetChatWindow('greet'),
    selfKey: modelId,
    flashExpression: (tag, ms) => (controllerRef.current as { flashExpression?: (t: typeof tag, d: number) => void } | null)?.flashExpression?.(tag, ms),
  });
  const [lifeRevision, setLifeRevision] = React.useState(0);
  const lifeContext = usePetLifeContext({ relationshipLevel, mood }, modelId, lifeRevision);
  const proposal = usePetProposal({
    blocked: quiet || inDnd || sleeping || voiceState !== 'idle' || script.isPlaying(),
    life: lifeContext,
    availability: {
      'scene-play': scriptReady && Boolean(playableScene) && !generated.loading,
      'scene-improvise': scriptReady && !generated.loading,
      'roam-walk': voiceSettings?.petRoamingEnabled === true && typeof bridge?.requestRoamingNow === 'function',
      'theater-open': typeof bridge?.openTheater === 'function',
      'memory-share': linesEnabled && settings?.selfMemoryEnabled !== false,
      'desire-share': linesEnabled && settings?.selfMemoryEnabled !== false,
      'chat-invite': true,
      'builtin-eat': scriptReady,
      'builtin-fat': scriptReady,
      'observation-followup': Boolean(observationSuggestion),
    },
    playableScene: playableScene
      ? { id: playableScene.id, title: generated.sceneMeta?.[playableScene.id]?.theme ?? null }
      : null,
    observation: observationSuggestion ?? null,
    execute: executeProposal,
    onDeclined: () => showLine(t('pet.proposal.declinedAck'), 2400),
    onDecision: (event) => {
      // v7.67 M5：观察提案不属于 Life Director 动作目录，不上报 life/decisions（避免 400 无效请求）
      if (event.candidate.id === 'observation-followup') return Promise.resolve();
      setLifeRevision((value) => value + 1);
      return reportProposalDecision(modelId, event as Parameters<typeof reportProposalDecision>[1]);
    },
  });
  const holdRoaming = usePetRoamingHold(Boolean(proposal.proposal));
  return { proposal, holdRoaming, offerProposal: proposal.offer };
}

export type PetStageProposalState = ReturnType<typeof usePetStageProposal>;
