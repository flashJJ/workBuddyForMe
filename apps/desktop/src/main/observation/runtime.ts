/**
 * v7.67 M2/M3：桌面观察运行时编排（武装/暂停/恢复/清除/停止、场景事件与短 TTL 场景）。
 * 纯逻辑模块：Electron / IPC / HTTP 均由外部注入，可在 node 单测中完整验证。
 */
import {
  OBSERVATION_SCENE_TTL_MS,
  type ObservationAnalyzeRequest,
  type ObservationSceneSummary,
} from '@wbfm/shared/schemas';
import type { ObservationDesktopStatus, ObservationSceneEvent } from '@wbfm/shared/observation';
import { createObservationAuditRing } from './audit';
import { createObservationPowerTracker, OBSERVATION_IDLE_SKIP_SEC, type ObservationPowerMonitorLike } from './context';
import type {
  ObservationAuditKind,
  ObservationAuditResult,
  ObservationForegroundProbe,
  ObservationFramePayload,
  ObservationRuntimeSettings,
  ObservationTickOutcome,
} from './contracts';
import { createObservationTick } from './runner/tick';
import { createObservationScheduler, type ObservationSchedulerTimers } from './scheduler';
import {
  DISABLED_OBSERVATION_SETTINGS,
  mergeObservationOnceSettings,
  normalizeObservationSettings,
  observationIntervalMs,
} from './settings';
import type { ObservationAnalyzeTransportResult } from './transport';

export { normalizeObservationSettings } from './settings';

export interface ObservationRuntimeDeps {
  monitor: ObservationPowerMonitorLike;
  probeForeground: () => Promise<ObservationForegroundProbe | null>;
  capture: () => Promise<ObservationFramePayload>;
  analyze: (payload: ObservationAnalyzeRequest) => Promise<ObservationAnalyzeTransportResult>;
  timers?: ObservationSchedulerTimers;
  now?: () => number;
  idleSkipSec?: number;
  sensitiveProcessNames?: readonly string[];
  auditLimit?: number;
  onStatus?: (status: ObservationDesktopStatus) => void;
  /** v7.67 M3：场景摘要事件（非敏感；用于短气泡/场景 store） */
  onScene?: (event: ObservationSceneEvent) => void;
  /** v7.67 M3：暂停/清除/关闭/停止时通知清理服务端短 TTL store */
  onInvalidate?: () => void;
}

export interface ObservationRuntime {
  configure(settings: ObservationRuntimeSettings): ObservationDesktopStatus;
  pause(): ObservationDesktopStatus;
  resume(): ObservationDesktopStatus;
  clear(): ObservationDesktopStatus;
  /** v7.67 M3：停止在途观察并丢弃结果（不清定时设置） */
  stopObserving(): ObservationDesktopStatus;
  /** v7.67 M3：手动单次入口（可携带设置快照，不受定时开关与退避影响；单飞互斥） */
  runOnce(settings?: ObservationRuntimeSettings): Promise<ObservationSceneSummary | null>;
  /** v7.67 M5：桌宠关闭即拆除（停定时器/丢在途/清场景/审计/服务端 store） */
  onPetClosed(): ObservationDesktopStatus;
  getScene(): ObservationSceneSummary | null;
  getStatus(): ObservationDesktopStatus;
  dispose(): void;
}

export function createObservationRuntime(deps: ObservationRuntimeDeps): ObservationRuntime {
  const now = deps.now ?? Date.now;
  const power = createObservationPowerTracker(deps.monitor);
  const audit = createObservationAuditRing(deps.auditLimit);
  const scheduler = createObservationScheduler({
    ...(deps.timers ? { timers: deps.timers } : {}),
    now,
  });

  let settings: ObservationRuntimeSettings = { ...DISABLED_OBSERVATION_SETTINGS };
  let userPaused = false;
  let permission: ObservationDesktopStatus['permission'] = 'unknown';
  let observing = false;
  let epoch = 0;
  let lastScene: { scene: ObservationSceneSummary; expiresAt: number } | null = null;
  let runOnceBusy = false;
  let inFlightTicks = 0;

  const clearScene = (): void => { lastScene = null; };
  const getScene = (): ObservationSceneSummary | null => {
    if (!lastScene) return null;
    if (now() > lastScene.expiresAt) {
      lastScene = null;
      return null;
    }
    return lastScene.scene;
  };
  const getStatus = (): ObservationDesktopStatus => ({
    permission,
    paused: userPaused,
    active: scheduler.isArmed() && !scheduler.isPaused() && !userPaused,
    observing,
    audits: audit.snapshot(),
  });
  const emitStatus = (): void => {
    try { deps.onStatus?.(getStatus()); } catch { /* 状态广播失败不影响调度/审计 */ }
  };
  const invalidateServerScene = (): void => {
    try { deps.onInvalidate?.(); } catch { /* 清理请求失败由短 TTL 自然过期兜底 */ }
  };
  const emitSceneCleared = (): void => {
    try { deps.onScene?.({ scene: null, trigger: 'cleared' }); } catch { /* 场景广播失败不影响清理 */ }
  };
  const invalidateScene = (): void => {
    clearScene();
    invalidateServerScene();
    emitSceneCleared();
  };
  const recordAudit = (
    at: number,
    decision: { allowed: boolean; reason: string },
    result: ObservationAuditResult,
    extra?: { provider?: string; kind?: ObservationAuditKind },
  ): void => {
    audit.push({
      at,
      provider: extra?.provider ?? 'observation-runtime',
      kind: extra?.kind ?? 'screenshot',
      decision,
      result,
    });
  };

  const rawTick = createObservationTick({
    now,
    idleSkipSec: deps.idleSkipSec ?? OBSERVATION_IDLE_SKIP_SEC,
    monitor: deps.monitor,
    probeForeground: deps.probeForeground,
    capture: deps.capture,
    analyze: deps.analyze,
    ...(deps.sensitiveProcessNames ? { sensitiveProcessNames: deps.sensitiveProcessNames } : {}),
    currentSettings: () => settings,
    currentEpoch: () => epoch,
    isUserPaused: () => userPaused,
    powerState: () => power.state(),
    onObservingChange: (next, runEpoch) => {
      if (runEpoch === epoch) observing = next;
    },
    onPermission: (next) => { permission = next; },
    onScene: (scene, runAt, trigger) => {
      lastScene = { scene, expiresAt: runAt + OBSERVATION_SCENE_TTL_MS };
      try { deps.onScene?.({ scene, trigger }); } catch { /* 场景广播失败不影响调度/审计 */ }
    },
    onAudit: recordAudit,
    invalidateScene,
    emitStatus,
  });

  // 单飞在途跟踪独立于 scheduler epoch：clear/rearm/pause 会重置调度代次，但旧抓屏/分析未 settle 前不得并发新轮次
  const tick: typeof rawTick = async (mode, override) => {
    inFlightTicks += 1;
    try {
      return await rawTick(mode, override);
    } finally {
      inFlightTicks -= 1;
    }
  };

  const clearData = (): void => {
    clearScene();
    audit.clear();
    emitSceneCleared();
  };

  const runScheduled = async (): Promise<ObservationTickOutcome> => {
    // 定时与手动单次互斥：有轮次仍在途时直接跳过并重新排下一完整间隔
    if (runOnceBusy || inFlightTicks > 0 || observing) return 'skipped';
    return tick('scheduled');
  };

  return {
    configure(raw) {
      const next = normalizeObservationSettings(raw);
      if (!next.enabled) {
        const hadState = scheduler.isArmed() || audit.size() > 0 || lastScene !== null ||
          userPaused || observing || settings.enabled;
        scheduler.cancel();
        power.detach();
        epoch += 1;
        observing = false;
        settings = next;
        userPaused = false;
        clearData();
        if (hadState) {
          invalidateServerScene();
          emitStatus();
        }
        return getStatus();
      }
      const previous = settings;
      const wasArmed = scheduler.isArmed();
      const changed = !wasArmed || previous.enabled !== true ||
        previous.petObservationIntervalSec !== next.petObservationIntervalSec ||
        previous.petObservationScreenshot !== next.petObservationScreenshot ||
        previous.petCloudVision !== next.petCloudVision ||
        previous.privacy !== next.privacy;
      settings = next;
      power.attach();
      if (!changed) return getStatus();
      // 从关闭/未武装转为启用时清掉历史“暂停”残留；已启用时改间隔保留用户暂停态
      if (!wasArmed || previous.enabled !== true) userPaused = false;
      epoch += 1;
      observing = false;
      clearScene();
      if (!scheduler.isArmed()) scheduler.arm(observationIntervalMs(settings), runScheduled);
      else scheduler.rearm(observationIntervalMs(settings));
      invalidateServerScene();
      emitSceneCleared();
      emitStatus();
      return getStatus();
    },
    pause() {
      userPaused = true;
      epoch += 1;
      observing = false;
      power.detach();
      scheduler.pause();
      clearData();
      invalidateServerScene();
      emitStatus();
      return getStatus();
    },
    resume() {
      userPaused = false;
      if (settings.enabled && scheduler.isArmed()) {
        power.attach();
        scheduler.resume();
      }
      emitStatus();
      return getStatus();
    },
    clear() {
      epoch += 1;
      observing = false;
      clearData();
      invalidateServerScene();
      if (settings.enabled && scheduler.isArmed() && !userPaused) scheduler.resetSchedule();
      emitStatus();
      return getStatus();
    },
    stopObserving() {
      epoch += 1;
      observing = false;
      clearScene();
      invalidateServerScene();
      emitSceneCleared();
      emitStatus();
      return getStatus();
    },
    async runOnce(raw) {
      if (runOnceBusy || inFlightTicks > 0 || scheduler.isRunning() || observing) return null;
      runOnceBusy = true;
      const previousScene = lastScene;
      try {
        const override = raw === undefined
          ? undefined
          : mergeObservationOnceSettings(settings, normalizeObservationSettings(raw));
        await tick('user_once', override);
        // 仅返回本次新产生的场景；视觉失败但降级兜底已广播时也应返回同一新场景，跳过/拒绝/敏感/清理返回 null
        return lastScene && lastScene !== previousScene ? lastScene.scene : null;
      } finally {
        runOnceBusy = false;
      }
    },
    onPetClosed() {
      const hadState = scheduler.isArmed() || audit.size() > 0 || lastScene !== null ||
        observing || userPaused || settings.enabled;
      scheduler.cancel();
      power.detach();
      epoch += 1;
      observing = false;
      userPaused = false;
      settings = { ...settings, enabled: false };
      clearData();
      invalidateServerScene();
      if (hadState) emitStatus();
      return getStatus();
    },
    getScene,
    getStatus,
    dispose() {
      scheduler.cancel();
      power.detach();
      epoch += 1;
      observing = false;
      userPaused = false;
      settings = { ...DISABLED_OBSERVATION_SETTINGS };
      clearData();
      invalidateServerScene();
    },
  };
}
