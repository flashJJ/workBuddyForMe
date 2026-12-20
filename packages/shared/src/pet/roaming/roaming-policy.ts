/**
 * v7.8 Task 6：桌宠漫游配置与暂停矩阵（纯函数，主进程/渲染层/设置 UI 共用）。
 * 约定：
 * - 默认关闭；配置经 voice settings 持久化，由 pet 窗口上报主进程；
 * - 暂停条件只依赖聚合信号，不采集窗口标题、屏幕正文或文件路径；
 * - 恢复必须在阻塞条件全部消失后连续满足宽限（grace），不得在锁屏/全屏中突然继续移动。
 */

export const PET_ROAMING_SCOPES = ['current-display'] as const;
export type PetRoamingScope = (typeof PET_ROAMING_SCOPES)[number];

export const PET_ROAMING_PAUSE_POLICIES = ['conservative', 'standard'] as const;
export type PetRoamingPausePolicy = (typeof PET_ROAMING_PAUSE_POLICIES)[number];

export interface PetRoamingConfig {
  enabled: boolean;
  scope: PetRoamingScope;
  pausePolicy: PetRoamingPausePolicy;
}

export const DEFAULT_PET_ROAMING_CONFIG: PetRoamingConfig = {
  enabled: false,
  scope: 'current-display',
  pausePolicy: 'conservative',
};

export type PetRoamingPauseReason =
  | 'manual'
  | 'disabled'
  | 'locked'
  | 'suspended'
  | 'fullscreen'
  | 'fullscreen-unknown'
  | 'meeting'
  | 'presentation'
  | 'battery'
  | 'remote-session'
  | 'busy';

export interface PetRoamingSignalSnapshot {
  locked: boolean;
  suspended: boolean;
  /** true=确认前台全屏；false=确认非全屏；null=当前环境检测不到（保守策略暂停） */
  fullscreen: boolean | null;
  meeting: boolean;
  presentation: boolean;
  onBattery: boolean;
  /** true=远程会话；false=本地；null=检测不到 */
  remoteSession: boolean | null;
}

export interface PetRoamingPauseDecision {
  paused: boolean;
  reasons: PetRoamingPauseReason[];
}

/** 恢复宽限：阻塞条件消失后需连续满足该时长才允许恢复移动 */
export const PET_ROAMING_RESUME_GRACE_MS = 3000;

/**
 * 暂停矩阵（纯函数）：
 * - 锁屏/睡眠/会议/演示/电池供电/远程会话/确认全屏 → 一律暂停；
 * - 全屏检测不到（fullscreen=null）：conservative 暂停，standard 不暂停（UI 明确提示仍可能移动）；
 * - 远程会话检测不到（null）不作为阻塞，仅在 UI 说明覆盖范围。
 */
export function evaluatePetRoamingPause(
  signals: PetRoamingSignalSnapshot,
  policy: PetRoamingPausePolicy,
): PetRoamingPauseDecision {
  const reasons: PetRoamingPauseReason[] = [];
  if (signals.locked) reasons.push('locked');
  if (signals.suspended) reasons.push('suspended');
  if (signals.fullscreen === true) reasons.push('fullscreen');
  else if (signals.fullscreen === null && policy === 'conservative') reasons.push('fullscreen-unknown');
  if (signals.meeting) reasons.push('meeting');
  if (signals.presentation) reasons.push('presentation');
  if (signals.onBattery) reasons.push('battery');
  if (signals.remoteSession === true) reasons.push('remote-session');
  return { paused: reasons.length > 0, reasons };
}

/** 主进程边界：未知/非法配置整条丢弃，不允许把畸形载荷当成已授权 */
export function sanitizePetRoamingConfig(input: unknown): PetRoamingConfig | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  if (typeof record.enabled !== 'boolean') return null;
  if (
    typeof record.scope !== 'string' ||
    !(PET_ROAMING_SCOPES as readonly string[]).includes(record.scope)
  ) {
    return null;
  }
  if (
    typeof record.pausePolicy !== 'string' ||
    !(PET_ROAMING_PAUSE_POLICIES as readonly string[]).includes(record.pausePolicy)
  ) {
    return null;
  }
  return {
    enabled: record.enabled,
    scope: record.scope as PetRoamingScope,
    pausePolicy: record.pausePolicy as PetRoamingPausePolicy,
  };
}

export interface PetRoamingResumeGateState {
  blocked: boolean;
  pendingSince: number | null;
  reasons: PetRoamingPauseReason[];
}

export interface PetRoamingResumeGateStep {
  state: PetRoamingResumeGateState;
  shouldPause: boolean;
  shouldResume: boolean;
}

export function createPetRoamingResumeGateState(): PetRoamingResumeGateState {
  return { blocked: false, pendingSince: null, reasons: [] };
}

/**
 * 纯状态机：阻塞时记录原因并清空宽限；条件解除后需连续满足 graceMs 才返回 shouldResume。
 * 再次阻塞（如锁屏/全屏重新出现）会重置宽限，避免在错误状态恢复移动。
 */
export function stepPetRoamingResumeGate(
  state: PetRoamingResumeGateState,
  decision: PetRoamingPauseDecision,
  now: number,
  graceMs: number = PET_ROAMING_RESUME_GRACE_MS,
): PetRoamingResumeGateStep {
  if (decision.paused) {
    return {
      state: { blocked: true, pendingSince: null, reasons: [...decision.reasons] },
      shouldPause: true,
      shouldResume: false,
    };
  }
  if (!state.blocked) {
    return { state, shouldPause: false, shouldResume: false };
  }
  const since = state.pendingSince ?? now;
  const grace = Math.max(0, graceMs);
  if (now - since < grace) {
    return {
      state: { blocked: true, pendingSince: since, reasons: [] },
      shouldPause: false,
      shouldResume: false,
    };
  }
  return {
    state: createPetRoamingResumeGateState(),
    shouldPause: false,
    shouldResume: true,
  };
}

/** 还需等待的宽限毫秒（0 表示可立即恢复或未处于宽限） */
export function remainingPetRoamingGraceMs(
  state: PetRoamingResumeGateState,
  now: number,
  graceMs: number = PET_ROAMING_RESUME_GRACE_MS,
): number {
  if (!state.blocked || state.pendingSince === null) return 0;
  return Math.max(0, Math.ceil(Math.max(0, graceMs) - (now - state.pendingSince)));
}
