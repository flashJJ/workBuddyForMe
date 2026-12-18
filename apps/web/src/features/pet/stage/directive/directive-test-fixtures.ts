// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import type { ComponentType, ReactNode } from 'react';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import { usePetDirective } from './hook/use-pet-directive';
import type { PerformanceSessionRuntime } from '@/features/stage/session';

type Handler = (request: unknown) => void;

export function fakeBridge() {
  let handler: Handler | null = null;
  let cancelHandler: ((requestId?: string) => void) | null = null;
  const report = vi.fn();
  const bridge = {
    onDirective: (cb: Handler) => {
      handler = cb;
      return () => {
        handler = null;
      };
    },
    onDirectiveCancel: (cb: (requestId?: string) => void) => {
      cancelHandler = cb;
      return () => { cancelHandler = null; };
    },
    reportDirectiveReceipt: report,
  } as unknown as WbfmPetBridge;
  return {
    bridge, report,
    emit: (request: unknown) => handler?.(request),
    emitCancel: (requestId?: string) => cancelHandler?.(requestId),
  };
}

/** 连续 await 微任务：hook 内部 finish() 有多层 async 跳转 */
export async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

export function setup(
  bridge: WbfmPetBridge,
  initial: { quiet?: boolean; sleeping?: boolean; dnd?: boolean; ready?: boolean } = {},
  session?: PerformanceSessionRuntime,
  wrapper?: ComponentType<{ children: ReactNode }>,
) {
  const showLine = vi.fn();
  const setCameraPreset = vi.fn();
  const setLightingPreset = vi.fn();
  const wake = vi.fn();
  let seatRevision = 0;
  const standUp = vi.fn(() => { seatRevision += 1; });
  const controllerRef = {
    current: {
      flashExpression: vi.fn(),
      clearFlash: vi.fn(),
      stopScriptMotion: vi.fn(() => true),
      stopStageMove: vi.fn(),
      playScriptMotion: vi.fn(() => true),
      playPose: vi.fn(() => true),
      attachProp: vi.fn(async () => true),
      showProp: vi.fn(async () => true),
      useProp: vi.fn(() => true),
      syncStageProps: vi.fn(),
      moveStageTo: vi.fn(),
      setStageFacing: vi.fn(),
      sitAtProp: vi.fn(() => { seatRevision += 1; return { ok: true, reasons: [] }; }),
      standUp,
      standUpIfRevision: vi.fn((revision: number) => {
        if (revision !== seatRevision) return false;
        standUp();
        return true;
      }),
      seatDebug: {
        weight: 0,
        get sequence() { return { phase: 'approach', failure: null, revision: seatRevision }; },
      },
      stageMove: { x: 0, z: 0 },
    },
  };
  const options = {
    controllerRef,
    showLine,
    quiet: initial.quiet ?? false,
    sleeping: initial.sleeping ?? false,
    dnd: initial.dnd ?? false,
    ready: initial.ready ?? true,
    stage: { setCameraPreset, setLightingPreset },
    wake,
    bridge,
    translate: (key: string) => key,
    ...(session ? { session } : {}),
  };
  const hook = renderHook(() => usePetDirective(options), wrapper ? { wrapper } : undefined);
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
