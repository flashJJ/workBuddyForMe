/**
 * v7.71 U2-2：pet directive 只读 dev/CDP 观测。
 * 不暴露 cancel/submit/controller，生产构建不安装；E2E 可显式 opt-in。
 */
import type { PerformanceSessionRuntime } from '@/features/stage/session';
import type { DirectiveActivityRegistry } from './pet-directive-registry';

export interface PetDirectiveDebugApi {
  snapshot(): {
    scope: 'pet-directive';
    generation: number;
    activities: ReturnType<DirectiveActivityRegistry['snapshot']>;
    recent: ReturnType<DirectiveActivityRegistry['recent']>;
    session: ReturnType<PerformanceSessionRuntime['getSnapshot']>;
  };
}

type DebugWindow = Window & { __petDirectiveDebug?: PetDirectiveDebugApi };

export function installPetDirectiveDebug(
  registry: DirectiveActivityRegistry,
  session: PerformanceSessionRuntime,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const e2eOptIn = (window as Window & { __WBFM_E2E__?: boolean }).__WBFM_E2E__ === true;
  if (process.env.NODE_ENV === 'production' && !e2eOptIn) return () => undefined;
  const target = window as DebugWindow;
  const previous = target.__petDirectiveDebug;
  const api: PetDirectiveDebugApi = {
    snapshot: () => ({
      scope: 'pet-directive',
      generation: session.generation,
      activities: registry.snapshot(),
      recent: registry.recent(),
      session: session.getSnapshot(),
    }),
  };
  target.__petDirectiveDebug = api;
  return () => {
    if (target.__petDirectiveDebug === api) target.__petDirectiveDebug = previous;
  };
}
