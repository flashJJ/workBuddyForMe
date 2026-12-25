/**
 * v7.35 M3：从 pet-manager.ts 纯搬运外迁的锚点暂停守卫（v7.11 Task 5）。
 *
 * 复用 v7.8 已批准暂停矩阵（保守策略：未确认全屏也暂停）：锚点 attached 时仅保留
 * powerMonitor 事件监听（锁屏/睡眠/电源，不启动轮询定时器）；进入 paused 才额外订阅
 * 信号源（带动 1s 轮询以等待解除）；detached/idle 全部释放。行为与原私有方法一致。
 */
import { evaluatePetRoamingPause } from '@wbfm/shared/pet';
import type { WindowAnchorStatus } from '../../pet-sit/window-anchor';
import type { PetSitController } from '../../pet-sit/pet-sit-controller';
import type { PetRoamingSignalSource } from '../roaming/pet-roaming-signals';

export interface AnchorPauseGuardDeps {
  signals: Pick<PetRoamingSignalSource, 'refresh' | 'read' | 'subscribe' | 'retainPowerEvents'>;
  sit: Pick<PetSitController, 'getAnchorSnapshot' | 'pauseAnchor' | 'resumeAnchor'>;
}

export class PetAnchorPauseGuard {
  private unsubscribe: (() => void) | null = null;
  private powerRelease: (() => void) | null = null;
  private resuming = false;

  constructor(private readonly deps: AnchorPauseGuardDeps) {}

  /** 锚点跟随复用 v7.8 已批准暂停矩阵（保守策略：未确认全屏也暂停）。 */
  readPaused(): boolean {
    try {
      this.deps.signals.refresh();
      return evaluatePetRoamingPause(this.deps.signals.read(), 'conservative').paused;
    } catch {
      return true; // 检测失败按保守策略暂停，避免未知环境下继续移动
    }
  }

  /**
   * 锚点 attached 时仅保留 powerMonitor 事件监听；进入 paused 才额外订阅信号源，
   * detached/idle 全部释放。
   */
  syncWatch(status: WindowAnchorStatus): void {
    if (status === 'paused') {
      this.retainPower();
      if (!this.unsubscribe) {
        this.unsubscribe = this.deps.signals.subscribe(() => this.tryResumePaused());
      }
      return;
    }
    this.releaseWatch();
    if (status === 'attached') this.retainPower();
    else this.releasePower();
  }

  releasePower(): void {
    const release = this.powerRelease;
    this.powerRelease = null;
    try { release?.(); } catch { /* 释放失败不影响状态机 */ }
  }

  releaseWatch(): void {
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = null;
    try { unsubscribe?.(); } catch { /* 退订失败不影响状态机 */ }
  }

  /** 外部会议/演示信号变化时立即同步锚点暂停/恢复，不等下一次低频复核。 */
  syncState(): void {
    const status = this.deps.sit.getAnchorSnapshot().status;
    if (status === 'attached' && this.readPaused()) {
      this.deps.sit.pauseAnchor('paused');
    } else if (status === 'paused') {
      this.tryResumePaused();
    }
  }

  private retainPower(): void {
    if (this.powerRelease) return;
    if (!this.deps.signals.retainPowerEvents) return;
    try { this.powerRelease = this.deps.signals.retainPowerEvents(); } catch { this.powerRelease = null; }
  }

  private tryResumePaused(): void {
    if (this.resuming) return;
    if (this.deps.sit.getAnchorSnapshot().status !== 'paused') return;
    this.resuming = true;
    try {
      if (this.readPaused()) return;
      this.deps.sit.resumeAnchor();
    } finally {
      this.resuming = false;
    }
  }
}
