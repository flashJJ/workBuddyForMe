import {
  applySessionIntent,
  createPerformanceSession,
  sessionSnapshot,
  type SessionDecision,
  type SessionIntent,
  type SessionSnapshot,
} from '@wbfm/shared/schemas';
import {
  createSessionWriterRegistry,
  type SessionCleanupTrigger,
  type SessionWriters,
  type SessionWriterRegistry,
} from '../session-writers';

export interface PerformanceSessionRuntime {
  readonly scope: string;
  begin(sceneId: string | null): void;
  bind(writers: SessionWriters): () => void;
  submit(intent: SessionIntent): SessionDecision & { entry?: Extract<SessionSnapshot['entries'][number], { kind: 'conflict' | 'degraded' }> };
  end(trigger?: SessionCleanupTrigger): void;
  /** 仅当 generation 仍匹配时清理；旧 Promise/旧窗口代际返回 false 且无副作用。 */
  endIfGeneration(generation: number, trigger?: SessionCleanupTrigger): boolean;
  enterAct(act: string | null): void;
  reset(): void;
  resetIfGeneration(generation: number): boolean;
  /** 精确释放某 owner 的全部 claims；不按场景/代际误伤新活动。 */
  release(owner: string): boolean;
  getSnapshot(): SessionSnapshot;
  /** 外部诊断槽位（如 replay）变化时通知订阅者，不改 claims。 */
  refresh(): void;
  subscribe(listener: () => void): () => void;
  /** 代际：每次 begin/reset 递增；异步清理可据此拒绝旧回调。 */
  readonly generation: number;
  readonly writers: SessionWriterRegistry;
}

export interface PerformanceSessionRuntimeOptions {
  scope: string;
  sceneId?: string | null;
  writers?: SessionWriterRegistry;
  /** 钩子卸载默认保留已绑定 writer；只有显式 dispose 才清栈。 */
  resetWriters?: boolean;
}

/**
 * v7.71 U1-2：可多实例 session。
 * 状态、订阅、writer 栈和 generation 都归属于 scope；不使用模块级当前实例。
 */
export function createPerformanceSessionRuntime(
  options: PerformanceSessionRuntimeOptions,
): PerformanceSessionRuntime {
  const writers = options.writers ?? createSessionWriterRegistry();
  let state = createPerformanceSession(options.sceneId ?? null);
  let cached: SessionSnapshot | null = null;
  let actId: string | null = null;
  let generation = 0;
  const listeners = new Set<() => void>();

  const changed = () => {
    cached = null;
    for (const listener of listeners) listener();
  };
  const end = (trigger: SessionCleanupTrigger = 'exit') => {
    writers.cleanup(trigger);
    state = createPerformanceSession(state.sceneId);
    actId = null;
    generation += 1;
    changed();
  };
  const reset = () => {
    generation += 1;
    state = createPerformanceSession(null);
    actId = null;
    if (options.resetWriters) writers.reset();
    changed();
  };

  return {
    scope: options.scope,
    writers,
    get generation() { return generation; },
    begin(sceneId) {
      generation += 1;
      state = createPerformanceSession(sceneId);
      actId = null;
      changed();
    },
    bind: (value) => writers.bind(value),
    submit(intent) {
      const before = state.entries.length;
      const decision = applySessionIntent(state, intent);
      state = decision.state;
      const entry = decision.state.entries.length > before
        ? decision.state.entries[decision.state.entries.length - 1]
        : undefined;
      if (decision.accepted) writers.dispatch(intent);
      changed();
      return { ...decision, ...(entry ? { entry } : {}) };
    },
    end,
    endIfGeneration(expected, trigger = 'exit') {
      if (expected !== generation) return false;
      end(trigger);
      return true;
    },
    enterAct(act) {
      actId = act;
      changed();
    },
    resetIfGeneration(expected) {
      if (expected !== generation) return false;
      reset();
      return true;
    },
    reset,
    release(owner) {
      const entries = Object.entries(state.claims);
      const nextClaims = Object.fromEntries(entries.filter(([, claim]) => claim.owner !== owner));
      if (Object.keys(nextClaims).length === entries.length) return false;
      state = { ...state, claims: nextClaims };
      changed();
      return true;
    },
    getSnapshot() {
      cached ??= sessionSnapshot(state, actId);
      return cached;
    },
    refresh: changed,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
