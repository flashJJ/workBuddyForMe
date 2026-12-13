// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import { usePetDirective } from './use-pet-directive';

type Handler = (request: unknown) => void;

export function fakeBridge() {
  let handler: Handler | null = null;
  let cancelHandler: (() => void) | null = null;
  const report = vi.fn();
  const bridge = {
    onDirective: (cb: Handler) => {
      handler = cb;
      return () => {
        handler = null;
      };
    },
    onDirectiveCancel: (cb: () => void) => {
      cancelHandler = cb;
      return () => { cancelHandler = null; };
    },
    reportDirectiveReceipt: report,
  } as unknown as WbfmPetBridge;
  return {
    bridge, report,
    emit: (request: unknown) => handler?.(request),
    emitCancel: () => cancelHandler?.(),
  };
}

/** 连续 await 微任务：hook 内部 finish() 有多层 async 跳转 */
export async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

export function setup(
  bridge: WbfmPetBridge,
  initial: { quiet?: boolean; sleeping?: boolean; dnd?: boolean } = {},
) {
  const showLine = vi.fn();
  const setCameraPreset = vi.fn();
  const setLightingPreset = vi.fn();
  const wake = vi.fn();
  const controllerRef = {
    current: {
      flashExpression: vi.fn(),
      playScriptMotion: vi.fn(() => true),
      playPose: vi.fn(() => true),
      attachProp: vi.fn(async () => true),
      showProp: vi.fn(async () => true),
      useProp: vi.fn(() => true),
      syncStageProps: vi.fn(),
      moveStageTo: vi.fn(),
      setStageFacing: vi.fn(),
      sitAtProp: vi.fn(() => ({ ok: true, reasons: [] })),
      standUp: vi.fn(),
      seatDebug: { weight: 0, sequence: { phase: 'approach', failure: null } },
      stageMove: { x: 0, z: 0 },
    },
  };
  const options = {
    controllerRef,
    showLine,
    quiet: initial.quiet ?? false,
    sleeping: initial.sleeping ?? false,
    dnd: initial.dnd ?? false,
    stage: { setCameraPreset, setLightingPreset },
    wake,
    bridge,
    translate: (key: string) => key,
  };
  const hook = renderHook(() => usePetDirective(options));
  return {
    ...hook,
    options,
    showLine,
    controllerRef,
    setCameraPreset,
    setLightingPreset,
    wake,
  };
}

export { act };
