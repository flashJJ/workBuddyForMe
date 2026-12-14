import type { SessionIntent } from '@wbfm/shared/schemas';

/**
 * v6.13 M2：会话写者契约。
 * 只有会话裁决通过的意图才会回调对应 writer；业务层只提交意图。
 */
export type SessionCleanupTrigger = 'exit' | 'replay' | 'interrupt' | 'act';

export interface SessionWriters {
  body?: (intent: SessionIntent) => void;
  face?: (intent: SessionIntent) => void;
  subtitle?: (intent: SessionIntent) => void;
  'root-local'?: (intent: SessionIntent) => void;
  scene?: (intent: SessionIntent) => void;
  prop?: (intent: SessionIntent) => void;
  scale?: (intent: SessionIntent) => void;
  camera?: (intent: SessionIntent) => void;
  audio?: (intent: SessionIntent) => void;
  cast?: (intent: SessionIntent) => void;
  cleanup?: (trigger: SessionCleanupTrigger) => void;
}

export interface SessionWriterRegistry {
  bind(writers: SessionWriters): () => void;
  active(): SessionWriters | null;
  dispatch(intent: SessionIntent): void;
  cleanup(trigger: SessionCleanupTrigger): void;
  reset(): void;
}

/** v7.71：每个 runtime/scope 持有独立 registry，避免 pet/theater 全局栈互覆。 */
export function createSessionWriterRegistry(): SessionWriterRegistry {
  const stack: SessionWriters[] = [];
  return {
    bind(writers) {
      stack.push(writers);
      let bound = true;
      return () => {
        if (!bound) return;
        bound = false;
        const index = stack.lastIndexOf(writers);
        if (index >= 0) stack.splice(index, 1);
      };
    },
    active: () => stack.length > 0 ? stack[stack.length - 1]! : null,
    dispatch(intent) {
      const writers = stack.at(-1);
      if (!writers) return;
      if (intent.channel === 'body') writers.body?.(intent);
      else if (intent.channel === 'face') writers.face?.(intent);
      else if (intent.channel === 'subtitle') writers.subtitle?.(intent);
      else if (intent.channel === 'root-local') writers['root-local']?.(intent);
      else if (intent.channel === 'scene') writers.scene?.(intent);
      else if (intent.channel === 'prop') writers.prop?.(intent);
      else if (intent.channel === 'scale') writers.scale?.(intent);
      else if (intent.channel === 'camera') writers.camera?.(intent);
      else if (intent.channel === 'audio') writers.audio?.(intent);
      else if (intent.channel === 'cast') writers.cast?.(intent);
    },
    cleanup: (trigger) => stack.at(-1)?.cleanup?.(trigger),
    reset: () => { stack.length = 0; },
  };
}

/** 旧舞台全局 facade 的默认 registry；新 runtime 应各自 create。 */
export const defaultSessionWriterRegistry = createSessionWriterRegistry();

export function bindSessionWriters(writers: SessionWriters): () => void {
  return defaultSessionWriterRegistry.bind(writers);
}

export function activeSessionWriters(): SessionWriters | null {
  return defaultSessionWriterRegistry.active();
}

export function dispatchSessionIntent(intent: SessionIntent): void {
  defaultSessionWriterRegistry.dispatch(intent);
}

export function dispatchSessionCleanup(trigger: SessionCleanupTrigger): void {
  defaultSessionWriterRegistry.cleanup(trigger);
}

export function resetSessionWriters(): void {
  defaultSessionWriterRegistry.reset();
}
