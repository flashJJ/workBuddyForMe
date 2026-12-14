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
  submit(intent: SessionIntent, options?: { runWriter?: boolean }): SessionDecision & {
    entry?: Extract<SessionSnapshot['entries'][number], { kind: 'conflict' | 'degraded' }>;
    /** writer 同步抛错时，claim 已受理但副作用未成功；不是播放完成回执。 */
    writerError?: string;
  };
  end(trigger?: SessionCleanupTrigger): void;
  /** 仅当 generation 仍匹配时清理；旧 Promise/旧窗口代际返回 false 且无副作用。 */
  endIfGeneration(generation: number, trigger?: SessionCleanupTrigger): boolean;
  enterAct(act: string | null): void;
  reset(): void;
  resetIfGeneration(generation: number): boolean;
  /** 精确释放某 owner 的全部 claims；不按场景/代际误伤新活动。 */
  release(owner: string): boolean;
  /** 只释放仍由指定 intent 持有的 claim；旧定时器不能删除同 owner 的新意图。 */
  releaseIntent(intentId: string): boolean;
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
    submit(intent, submitOptions?: { runWriter?: boolean }) {
      const before = state.entries.length;
      const beforeRejected = state.rejected;
      const decision = applySessionIntent(state, intent);
      state = decision.state;
      // 会话按 kind/channel/owner/reason 去重；重复冲突不会新增 entry，
      // 但本次回执仍需带回原来的稳定原因，不能退化成无 reason 的 rejected。
      let entry = decision.state.entries.length > before
        ? decision.state.entries[decision.state.entries.length - 1]
        : undefined;
      if (!entry && decision.state.rejected > beforeRejected) {
        const resourceKey = intent.key ?? (intent.channel === 'camera' ||
          intent.channel === 'audio' || intent.channel === 'cast' ? intent.channel : null);
        const regions = intent.regions?.filter(Boolean) ?? [];
        const systemReason = intent.channel === 'body'
          ? (regions.length === 0 ? 'missing-regions' : null)
          : (resourceKey === null ? 'missing-key' : null);
        const expectedDegradedReason = intent.degraded?.reason ?? systemReason;
        for (let index = decision.state.entries.length - 1; index >= 0; index -= 1) {
          const candidate = decision.state.entries[index]!;
          if (candidate.channel !== intent.channel || candidate.owner !== intent.owner) continue;
          if (candidate.kind === 'degraded') {
            if (expectedDegradedReason && candidate.reason === expectedDegradedReason) {
              entry = candidate;
              break;
            }
            continue;
          }
          if (intent.degraded || candidate.kind !== 'conflict') continue;
          if (intent.channel === 'body') {
            if (candidate.region && regions.includes(candidate.region)) {
              const owner = state.claims[`body:${candidate.region}`]?.owner;
              if (!owner || owner === candidate.other) {
                entry = candidate;
                break;
              }
            }
            continue;
          }
          const owner = resourceKey ? state.claims[resourceKey]?.owner : undefined;
          if (resourceKey && owner && owner !== intent.owner && owner === candidate.other) {
            entry = candidate;
            break;
          }
        }
      }
      let writerError: string | undefined;
      if (decision.accepted && submitOptions?.runWriter !== false) {
        try {
          writers.dispatch(intent);
        } catch (error) {
          writerError = error instanceof Error ? error.name || 'writer-error' : 'writer-error';
        }
      }
      changed();
      return { ...decision, ...(entry ? { entry } : {}), ...(writerError ? { writerError } : {}) };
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
    releaseIntent(intentId) {
      const entries = Object.entries(state.claims);
      const nextClaims = Object.fromEntries(
        entries.filter(([, claim]) => claim.intentId !== intentId),
      );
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
