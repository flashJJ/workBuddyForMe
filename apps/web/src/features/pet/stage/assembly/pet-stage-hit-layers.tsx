'use client';

import * as React from 'react';
import { PetFrameOverlay } from '@/features/background';
import { PetHitBody, PetHitHead } from '../../pet-hit-regions';
import { openPetChatWindow } from '../../pet-bridge';
import type { PetStageInteraction } from './use-pet-stage-interaction';

type PetHitBodyProps = React.ComponentProps<typeof PetHitBody>;

export interface PetStageHitLayersProps {
  bridge: PetHitBodyProps['bridge'];
  controllerRef: PetHitBodyProps['controllerRef'];
  handleHitInteraction: PetHitBodyProps['resolveAndDispatch'];
  interaction: PetStageInteraction;
}

/** v7.35 M2：从 PetStage 纯搬运外迁的描边与命中盒层（身体/头部盒 + 双击开私聊窗） */
export function PetStageHitLayers({
  bridge, controllerRef, handleHitInteraction, interaction,
}: PetStageHitLayersProps) {
  return (
    <>
      <PetFrameOverlay />
      <PetHitBody
        bridge={bridge}
        controllerRef={controllerRef}
        resolveAndDispatch={handleHitInteraction}
        onDragBegin={interaction.onDragBegin}
        onDragEnd={interaction.onBodyDragEnd}
      />
      {/* v6.4 M1：双击桌宠打开独立私聊窗；工作深链仍由工作气泡自己承接 */}
      <PetHitHead
        bridge={bridge}
        controllerRef={controllerRef}
        resolveAndDispatch={handleHitInteraction}
        onDragBegin={interaction.onHeadDragBegin}
        onDragEnd={interaction.onHeadDragEnd}
        onActivate={() => openPetChatWindow()}
      />
    </>
  );
}
