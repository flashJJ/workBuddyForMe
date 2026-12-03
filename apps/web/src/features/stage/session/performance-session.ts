import {
  applySessionIntent,
  createPerformanceSession,
  sessionSnapshot,
  SESSION_PRIORITY,
  type SessionDecision,
  type SessionIntent,
} from '@wbfm/shared/schemas';

/**
 * v6.13 M0：演出会话的窗口级单例。
 *
 * 只观察、不驱动：剧本/presence 把意图交进来，这里给出裁决与快照；
 * 旧直写路径全部保留，写者切换在 M2。
 */
let state = createPerformanceSession(null);

export const performanceSession = {
  begin(sceneId: string | null): void {
    state = createPerformanceSession(sceneId);
  },
  submit(intent: SessionIntent): SessionDecision {
    const decision = applySessionIntent(state, intent);
    state = decision.state;
    return decision;
  },
  /** presence 行为切换（观测用）：只有上半身粗粒度区域 */
  submitBehavior(owner: string, behaviorId: string): SessionDecision {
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
  snapshot() {
    return sessionSnapshot(state);
  },
  /** 场景收场：清空归属与清单，保留 sceneId 供快照回查 */
  end(): void {
    state = createPerformanceSession(state.sceneId);
  },
  reset(): void {
    state = createPerformanceSession(null);
  },
};
