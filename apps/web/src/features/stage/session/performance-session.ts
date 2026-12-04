import {
  applySessionIntent,
  createPerformanceSession,
  replaySessionSnapshot,
  sessionSnapshot,
  SESSION_PRIORITY,
  type SessionDecision,
  type SessionEntry,
  type SessionIntent,
  type SessionReplay,
  type SessionSnapshot,
  type SessionSnapshotDocument,
} from '@wbfm/shared/schemas';
import {
  bindSessionWriters,
  dispatchSessionCleanup,
  dispatchSessionIntent,
  type SessionCleanupTrigger,
  type SessionWriters,
} from './session-writers';

/**
 * v6.13 M2/M4 / v6.14 M0：演出会话的窗口级单例。
 *
 * 会话是唯一写入口：`submit()` 裁决通过后由会话回调 writer 执行；
 * M4：提供可订阅的只读快照（面板与 `__stageDebug.session` / `__petDebug.session` 共用）。
 */
let state = createPerformanceSession(null);
let cachedSnapshot: SessionSnapshot | null = null;
/** v6.15 M0：导入快照的只读回放（诊断槽位，不参与写路径） */
let replay: SessionReplay | null = null;
/** v6.16 M1：当前幕次（诊断槽位，随会话快照暴露） */
let actId: string | null = null;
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
    actId = null;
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
    if (decision.accepted) dispatchSessionIntent(intent);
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
    cachedSnapshot ??= sessionSnapshot(state, actId);
    return cachedSnapshot;
  },
  snapshot() {
    return this.getSnapshot();
  },
  /**
   * v6.15 M0：导入快照 → 只读回放。
   * 只写诊断槽位，不转成 `SessionIntent`、不调用 writer、不改 claims。
   */
  loadReplay(document: SessionSnapshotDocument): SessionReplay {
    replay = replaySessionSnapshot(document);
    changed();
    return replay;
  },
  getReplay(): SessionReplay | null {
    return replay;
  },
  clearReplay(): void {
    replay = null;
    changed();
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
    actId = null;
    changed();
  },
  /** v6.16 M1：进入新幕（只更新诊断槽位；换景与清理由调用方经 end('act') 执行） */
  enterAct(act: string | null): void {
    actId = act;
    changed();
  },
  /** 钩子卸载：只清状态，不触发清理（卸载路径由调用方自行收尾，避免对已卸载组件写状态） */
  reset(): void {
    state = createPerformanceSession(null);
    actId = null;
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
