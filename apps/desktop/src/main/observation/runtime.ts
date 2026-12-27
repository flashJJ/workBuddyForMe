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
    active: scheduler.isArmed() && !scheduler.isPaused(),
    observing,
    audits: audit.snapshot(),
  });
  const emitStatus = (): void => {
    try { deps.onStatus?.(getStatus()); } catch { /* 状态广播失败不影响调度/审计 */ }
  };
  const invalidateServerScene = (): void => {
    try { deps.onInvalidate?.(); } catch { /* 清理请求失败由短 TTL 自然过期兜底 */ }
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

  const tick = createObservationTick({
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
    clearScene,
    emitStatus,
  });

  const clearData = (): void => {
    clearScene();
    audit.clear();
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
      const changed = !scheduler.isArmed() || previous.enabled !== true ||
        previous.petObservationIntervalSec !== next.petObservationIntervalSec ||
        previous.petObservationScreenshot !== next.petObservationScreenshot ||
        previous.petCloudVision !== next.petCloudVision ||
        previous.privacy !== next.privacy;
      settings = next;
      power.attach();
      if (!changed) return getStatus();
      epoch += 1;
      observing = false;
      clearScene();
      if (!scheduler.isArmed()) scheduler.arm(observationIntervalMs(settings), () => tick('scheduled'));
      else scheduler.rearm(observationIntervalMs(settings));
      invalidateServerScene();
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
      emitStatus();
      return getStatus();
    },
    async runOnce(raw) {
      if (runOnceBusy || scheduler.isRunning() || observing) return null;
      runOnceBusy = true;
      try {
        const override = raw === undefined ? undefined : normalizeObservationSettings(raw);
        const outcome = await tick('user_once', override);
        return outcome === 'failure' ? null : getScene();
      } finally {
        runOnceBusy = false;
      }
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
