import {
  applySessionIntent,
  createPerformanceSession,
  sessionSnapshot,
  SESSION_PRIORITY,
  type SessionDecision,
  type SessionEntry,
  type SessionIntent,
  type SessionSnapshot,
} from '@wbfm/shared/schemas';
import { LEGACY_DIRECT_WRITE } from './legacy-write';
import {
  bindSessionWriters,
  dispatchSessionCleanup,
  dispatchSessionIntent,
  type SessionCleanupTrigger,
  type SessionWriters,
} from './session-writers';

/**
 * v6.13 M2/M4：演出会话的窗口级单例。
 *
 * 会话是唯一写入口：`submit()` 裁决通过后由会话回调 writer 执行；
 * legacy 开关为 true 时退回 v6.12 直写（会话只观测），仅保留一个版本。
 * M4：提供可订阅的只读快照（面板与 `__stageDebug.session` / `__petDebug.session` 共用）。
 */
let state = createPerformanceSession(null);
let cachedSnapshot: SessionSnapshot | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  cachedSnapshot = null;
  for (const listener of listeners) listener();
}

export interface SessionSubmitResult extends SessionDecision {
  /** 本次提交新增的冲突/降级条目（无新增时为 undefined） */
  entry?: SessionEntry;
}

export const performanceSession = {
  begin(sceneId: string | null): void {
    state = createPerformanceSession(sceneId);
    changed();
  },
  bind(writers: SessionWriters): () => void {
    return bindSessionWriters(writers);
  },
  submit(intent: SessionIntent): SessionSubmitResult {
    const before = state.entries.length;
    const decision = applySessionIntent(state, intent);
    state = decision.state;
    const entry = state.entries.length > before ? state.entries[state.entries.length - 1] : undefined;
    if (decision.accepted && !LEGACY_DIRECT_WRITE) dispatchSessionIntent(intent);
    changed();
    return { ...decision, entry };
  },
  /** presence 行为切换：经骨相通道提交，由 body writer 落到控制器 */
  submitBehavior(owner: string, behaviorId: string): SessionSubmitResult {
    return this.submit({
      id: `${owner}:${behaviorId}:${Math.round(performance.now())}`,
      owner,
      channel: 'body',
      regions: ['upperBody'],
      priority: SESSION_PRIORITY.motion,
      at: Math.round(performance.now()),
      payload: behaviorId,
    });
  },
  /** v6.13 M4：只读快照（缓存引用，供 useSyncExternalStore 稳定比较） */
  getSnapshot(): SessionSnapshot {
    cachedSnapshot ??= sessionSnapshot(state);
    return cachedSnapshot;
  },
  snapshot() {
    return this.getSnapshot();
  },
  /** v6.13 M4：订阅会话变化（面板 / debug） */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** 收场/重播/打断：先由 writer 统一清理，再清空归属与清单（保留 sceneId 供快照回查） */
  end(trigger: SessionCleanupTrigger = 'exit'): void {
    dispatchSessionCleanup(trigger);
    state = createPerformanceSession(state.sceneId);
    changed();
  },
  /** 钩子卸载：只清状态，不触发清理（卸载路径由调用方自行收尾，避免对已卸载组件写状态） */
  reset(): void {
    state = createPerformanceSession(null);
    changed();
  },
};

/** 降级清单投影：`reason` 形如 `actor:<id>` / `scene:<id>` / `prop:<id>` / `guest:<id>` */
export function sessionProblemEntries(): { kind: string; id: string }[] {
  return state.entries
    .filter((entry) => entry.kind === 'degraded')
    .map((entry) => {
      const [kind, ...rest] = entry.reason.split(':');
      return { kind: kind ?? 'unknown', id: rest.join(':') || entry.owner };
    });
}
