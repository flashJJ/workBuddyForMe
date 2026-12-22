import { vi } from 'vitest';
import {
  petPerformanceCommandSchema,
  type PetPerformanceAction,
} from '@wbfm/shared/schemas';
import type { PetDirectiveEnv } from '../execute';
import type { PetStagePropPlacement } from '../prop-plan';

export function action(input: unknown): PetPerformanceAction {
  return petPerformanceCommandSchema.parse(input) as PetPerformanceAction;
}

export function setup() {
  const flashExpression = vi.fn();
  const playScriptMotion = vi.fn(() => true);
  const playPose = vi.fn(() => true);
  const attachProp = vi.fn(async () => true);
  const showProp = vi.fn(async () => true);
  const useProp = vi.fn(() => true);
  const syncStageProps = vi.fn();
  const moveStageTo = vi.fn();
  const setStageFacing = vi.fn();
  const showLine = vi.fn();
  const setCameraPreset = vi.fn();
  const setLightingPreset = vi.fn();
  let plan: readonly PetStagePropPlacement[] = [];
  const commit = vi.fn((next: readonly PetStagePropPlacement[]) => {
    plan = next;
  });
  const propPlan = { get: () => plan, commit };
  const env: PetDirectiveEnv = {
    controller: {
      flashExpression,
      playScriptMotion,
      playPose,
      attachProp,
      showProp,
      useProp,
      syncStageProps,
      moveStageTo,
      setStageFacing,
      stageMove: { x: 0, z: 0 },
    },
    showLine,
    stage: { setCameraPreset, setLightingPreset },
    propPlan,
  };
  return {
    flashExpression,
    playScriptMotion,
    playPose,
    attachProp,
    showProp,
    useProp,
    syncStageProps,
    moveStageTo,
    setStageFacing,
    showLine,
    setCameraPreset,
    setLightingPreset,
    commit,
    env,
  };
}
