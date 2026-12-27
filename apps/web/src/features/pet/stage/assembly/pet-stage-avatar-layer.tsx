'use client';

import * as React from 'react';
import { AvatarCanvasRouter, type ExpressionTag } from '@/features/avatar';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import { PetBackground } from '@/features/background';
import type { PetStageFoundation } from './use-pet-stage-foundation';
import type { PetStagePerformance } from './use-pet-stage-performance';
import type { PetStageProps } from './pet-stage-props';
import type { PetStageRect } from '../content-box';

interface PetStageAvatarLayerProps {
  base: PetStageFoundation;
  perf: PetStagePerformance;
  expression: ExpressionTag;
  getLevel: () => number;
  attentionTarget: AttentionTarget | null;
  resolveAttentionScreen: NonNullable<PetStageProps['resolveAttentionScreen']>;
  pseudoRect: PetStageRect;
}

/** v7.35 M2：从 PetStage 纯搬运外迁的舞台画布层（背景 + AvatarCanvasRouter 接线） */
export function PetStageAvatarLayer({
  base, perf, expression, getLevel, attentionTarget, resolveAttentionScreen, pseudoRect,
}: PetStageAvatarLayerProps) {
  const {
    modelId, voiceState, controllerRef, setRigReady, mood, relationshipLevel, frameMode,
    sleeping, petSize, chibi, voiceSettings, stageRigs, onModelRect,
  } = base;
  const { faceAway, script } = perf;
  return (
    <div className="absolute inset-0"><PetBackground rect={pseudoRect} />
      <AvatarCanvasRouter
        modelId={modelId}
        expression={expression}
        getLevel={getLevel}
        speaking={voiceState === 'speaking'}
        controllerRef={controllerRef}
        onReady={() => setRigReady((prev) => ({ modelId, tick: (prev?.modelId === modelId ? prev.tick : 0) + 1 }))}
        interactive={true}
        mood={mood}
        relationshipLevel={relationshipLevel}
        frameMode={frameMode}
        sleeping={sleeping}
        faceAway={faceAway}
        attentionEnabled={true}
        attentionTarget={attentionTarget}
        resolveAttentionScreen={resolveAttentionScreen}
        petSize={petSize}
        chibi={chibi}
        scenePropsEnabled={voiceSettings?.petScenePropsEnabled !== false}
        cameraRig={stageRigs.cameraRig}
        lightingRig={stageRigs.lightingRig}
        onModelRect={onModelRect}
        onFrame={script.onFrame}
      />
    </div>
  );
}
