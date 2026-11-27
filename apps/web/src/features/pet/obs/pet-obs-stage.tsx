'use client';

import * as React from 'react';
import { AvatarCanvasRouter, type Live2dController } from '@/features/avatar';

/**
 * v5.7 OBS 舞台：只渲染角色本身。
 * 刻意不挂：命中盒、拖拽、右键菜单、气泡、字幕、工作信号、语音、SSE、bridge 上报。
 */
export function PetObsStage({ modelId }: { modelId: string }) {
  const controllerRef = React.useRef<Live2dController | null>(null);
  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-transparent"
      data-testid="pet-obs-stage"
    >
      <AvatarCanvasRouter
        modelId={modelId}
        expression="neutral"
        getLevel={() => 0}
        speaking={false}
        controllerRef={controllerRef}
        interactive={false}
        frameMode="idle"
        petSize="md"
      />
    </div>
  );
}
