/**
 * v7.9：approach 会话的纯状态辅助：漫游快照分类与过期定时/信号订阅传输层。
 * 不直接写窗口，不调用控制器；所有副作用经注入回调。
 */
import type { ApproachPauseReason } from '@wbfm/shared/schemas';
import type { RoamSnapshot } from '../motion/pet-roaming';
import { mapRoamPauseReason } from './approach-context';

export type ApproachRoamAction =
  | { kind: 'arrived' }
  | { kind: 'takeover'; reason: 'drag' | 'preempted' }
  | { kind: 'abort'; reason: string; pauseReason: ApproachPauseReason | null }
  | { kind: 'return-home' }
  | { kind: 'none' };

/** 将漫游状态回调映射为 approach 会话动作；具体是否活跃由 coordinator 结合 movementId 判定。 */
export function classifyApproachRoamSnapshot(snapshot: RoamSnapshot): ApproachRoamAction {
  if (snapshot.state === 'stopped' || snapshot.state === 'idle') {
    const reason = snapshot.stopReason ?? 'stopped';
    if (reason === 'arrived') return { kind: 'arrived' };
    if (reason === 'drag' || reason === 'preempted') return { kind: 'takeover', reason };
    return { kind: 'abort', reason, pauseReason: null };
  }
  if (snapshot.state === 'returning') return { kind: 'return-home' };
  if (snapshot.state === 'paused') {
    const mapped = mapRoamPauseReason(snapshot.pausedReason);
    return { kind: 'abort', reason: mapped ?? snapshot.pausedReason ?? 'paused', pauseReason: mapped };
  }
  return { kind: 'none' };
}

export interface ApproachTransportDeps {
  now: () => number;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  subscribeSignals: (listener: () => void) => () => void;
  refreshSignals?: () => void;
}

/** 会话期 TTL 定时器与暂停信号订阅；重复 attach 先释放旧资源。 */
export class ApproachTransport {
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private detachSignals: (() => void) | null = null;

  constructor(private readonly deps: ApproachTransportDeps) {}

  attach(expiresAt: number | undefined, onExpire: () => void, onSignal: () => void): void {
    this.release();
    const setter = this.deps.setTimeout ?? setTimeout;
    if (typeof expiresAt === 'number' && Number.isFinite(expiresAt)) {
      const delay = Math.max(1, Math.ceil(expiresAt - this.deps.now()));
      this.expiryTimer = setter(() => {
        this.expiryTimer = null;
        onExpire();
      }, delay);
    }
    this.detachSignals = this.deps.subscribeSignals(onSignal);
    this.deps.refreshSignals?.();
  }

  release(): void {
    if (this.expiryTimer !== null) {
      const clearer = this.deps.clearTimeout ?? clearTimeout;
      clearer(this.expiryTimer);
      this.expiryTimer = null;
    }
    const detach = this.detachSignals;
    this.detachSignals = null;
    if (detach) { try { detach(); } catch { /* 订阅释放失败不影响停止 */ } }
  }
}
