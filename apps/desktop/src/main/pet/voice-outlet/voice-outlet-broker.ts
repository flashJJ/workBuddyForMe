/**
 * v6.4 M2：语音出口仲裁状态机（主进程唯一 owner）。
 *
 * 只做「谁有权出声」的裁决与广播；音频帧仍走各窗口 SSE/播放队列。
 */
import type {
  VoiceClaimResult,
  VoiceOwnerEvent,
  VoiceOwnerSnapshot,
  VoiceWindowRole,
} from '@wbfm/shared/pet';

export interface VoiceOutletBrokerDeps {
  /** 向指定角色窗口广播 owner 事件；窗口不存在时静默忽略 */
  send(role: VoiceWindowRole, event: VoiceOwnerEvent): void;
  /** 当前角色窗口的 webContents（sender 判定用）；未打开返回 null */
  getSender(role: VoiceWindowRole): unknown | null;
  /** v7.71 U6-1：出口易主（含关窗释放）时通知表层清理旧场景表现。 */
  onOwnerChanged?: (ownerId: VoiceWindowRole, previous: VoiceWindowRole) => void;
}

export class VoiceOutletBroker {
  private ownerId: VoiceWindowRole = 'main';
  private epoch = 0;

  constructor(private readonly deps: VoiceOutletBrokerDeps) {}

  /** 活跃操作抢占：总是授予，旧 owner 收 revoked，新 owner 收 granted */
  claim(role: VoiceWindowRole): VoiceClaimResult {
    const previous = this.ownerId;
    this.epoch += 1;
    this.ownerId = role;
    if (previous !== role) {
      this.deps.send(previous, { ownerId: role, epoch: this.epoch, state: 'revoked' });
      this.deps.onOwnerChanged?.(role, previous);
    }
    this.deps.send(role, { ownerId: role, epoch: this.epoch, state: 'granted' });
    return { granted: true, ownerId: role, epoch: this.epoch };
  }

  /** 仅当前 owner 有效；携带 epoch 时旧代际 release 忽略；释放后回落主窗 */
  release(role: VoiceWindowRole, epoch?: number): void {
    if (role !== this.ownerId) return;
    if (epoch !== undefined && epoch !== this.epoch) return;
    const previous = this.ownerId;
    this.epoch += 1;
    this.ownerId = 'main';
    this.deps.send(role, { ownerId: 'main', epoch: this.epoch, state: 'released' });
    if (role !== 'main') {
      this.deps.send('main', { ownerId: 'main', epoch: this.epoch, state: 'granted' });
      this.deps.onOwnerChanged?.('main', previous);
    }
  }

  /** 私聊窗/舞台窗关闭或崩溃：等价释放，避免 owner 悬空 */
  handleWindowClosed(role: VoiceWindowRole): void {
    if (role !== 'main') this.release(role);
  }

  getState(): VoiceOwnerSnapshot {
    return { ownerId: this.ownerId, epoch: this.epoch };
  }

  /** sender 是否为当前 owner 窗口（pet:relay / pet:directive 过滤用） */
  isOwnerSender(sender: unknown): boolean {
    if (sender === null || sender === undefined) return false;
    return sender === this.deps.getSender(this.ownerId);
  }
}
