'use client';

import * as React from 'react';
import {
  InteractionIntentCoordinator,
  type InteractionCoordinatorSnapshot,
  type InteractionSessionRuntimeLike,
} from './intent-coordinator';

export interface PetInteractionDebugApi {
  snapshot(): InteractionCoordinatorSnapshot;
}

type DebugWindow = Window & { __petInteractionDebug?: PetInteractionDebugApi };

/** 每个 PetStage 一个协调器；换模型时作废旧 generation，卸载恢复旧全局调试值并释放 session claims。 */
export function useInteractionIntentCoordinator(
  modelId: string,
  session?: InteractionSessionRuntimeLike,
): InteractionIntentCoordinator {
  const coordinator = React.useMemo(
    () => new InteractionIntentCoordinator(session ? { session } : undefined),
    [session],
  );

  React.useEffect(() => {
    coordinator.reset();
    return () => coordinator.dispose();
  }, [coordinator, modelId]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return () => undefined;
    const e2eOptIn = (window as Window & { __WBFM_E2E__?: boolean }).__WBFM_E2E__ === true;
    if (process.env.NODE_ENV === 'production' && !e2eOptIn) return () => undefined;
    const target = window as DebugWindow;
    const previous = target.__petInteractionDebug;
    const api: PetInteractionDebugApi = { snapshot: () => coordinator.snapshot() };
    target.__petInteractionDebug = api;
    return () => {
      if (target.__petInteractionDebug === api) target.__petInteractionDebug = previous;
    };
  }, [coordinator]);

  return coordinator;
}
