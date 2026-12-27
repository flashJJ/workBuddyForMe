/**
 * v7.67 M2：桌面观察运行时编排（武装/暂停/恢复/清除、定时单次执行、在途丢弃、审计与短 TTL 场景）。
 * 纯逻辑模块：Electron / IPC / HTTP 均由外部注入，可在 node 单测中完整验证。
 */
import {
  OBSERVATION_PAUSE_REASONS,
  OBSERVATION_SCENE_TTL_MS,
  evaluateObservationRequest,
  type ObservationAnalyzeRequest,
  type ObservationSceneSummary,
} from '@wbfm/shared/schemas';
import type { ObservationDesktopStatus } from '@wbfm/shared/observation';
import { createObservationAuditRing } from './audit';
import { mapCaptureError } from './capture';
import {
  buildObservationContext,
  createObservationPowerTracker,
  foregroundAppLabel,
  OBSERVATION_IDLE_SKIP_SEC,
  type ObservationPowerMonitorLike,
} from './context';
import type {
  ObservationAuditKind,
  ObservationAuditResult,
  ObservationForegroundProbe,
  ObservationFramePayload,
  ObservationRuntimeSettings,
  ObservationTickOutcome,
} from './contracts';
import { createObservationScheduler, type ObservationSchedulerTimers } from './scheduler';
import {
  DISABLED_OBSERVATION_SETTINGS,
  normalizeObservationSettings,
  observationIntervalMs,
  observationPolicySettings,
} from './settings';
import type { ObservationAnalyzeTransportResult } from './transport';

export { normalizeObservationSettings } from './settings';

const RUNTIME_AUDIT_PROVIDER = 'observation-runtime';
const ANALYSIS_FAILURE_REASONS = new Set(['analysis-timeout', 'analysis-failed', 'invalid-output']);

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
}

export interface ObservationRuntime {
  configure(settings: ObservationRuntimeSettings): ObservationDesktopStatus;
  pause(): ObservationDesktopStatus;
  resume(): ObservationDesktopStatus;
  clear(): ObservationDesktopStatus;
  /** M3 单次入口预留：不受定时开关/退避影响，仍受暂停门与截图授权约束，单飞互斥 */
  runOnce(): Promise<ObservationSceneSummary | null>;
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
    audits: audit.snapshot(),
  });

  const emitStatus = (): void => {
    try {
      deps.onStatus?.(getStatus());
    } catch {
      // 状态广播失败不影响调度/审计
    }
  };

  const recordAudit = (
    at: number,
    decision: { allowed: boolean; reason: string },
    result: ObservationAuditResult,
    extra?: { provider?: string; kind?: ObservationAuditKind },
  ): void => {
    audit.push({
      at,
      provider: extra?.provider ?? RUNTIME_AUDIT_PROVIDER,
      kind: extra?.kind ?? 'screenshot',
      decision,
      result,
    });
  };

  const idleSeconds = (): number => {
    try { return deps.monitor.getSystemIdleTime(); } catch { return 0; }
  };

  const execute = async (mode: 'scheduled' | 'user_once'): Promise<ObservationTickOutcome> => {
    const runEpoch = epoch;
    const runAt = now();
    const current = settings;
    if (mode === 'scheduled' && idleSeconds() >= (deps.idleSkipSec ?? OBSERVATION_IDLE_SKIP_SEC)) {
      return 'skipped';
    }
    let foreground: ObservationForegroundProbe | null = null;
    try {
      foreground = await deps.probeForeground();
    } catch {
      foreground = null;
    }
    if (runEpoch !== epoch) return 'skipped';

    const snapshot = buildObservationContext({
      power: power.state(),
      privacy: current.privacy === true,
      userPaused,
      foreground,
      ...(deps.sensitiveProcessNames ? { sensitiveProcessNames: deps.sensitiveProcessNames } : {}),
    });
    const decision = evaluateObservationRequest({
      kind: 'screenshot',
      mode,
      settings: observationPolicySettings(current),
      context: snapshot.context,
    });
    if (!decision.allowed) {
      if ((OBSERVATION_PAUSE_REASONS as readonly string[]).includes(decision.reason)) clearScene();
      recordAudit(runAt, decision, 'unavailable');
      emitStatus();
      return 'skipped';
    }
    // 定时轮次拿不到前台矩形时保守跳过并记 unavailable；单次明确请求仍可执行
    if (mode === 'scheduled' && !snapshot.fullscreenKnown) {
      recordAudit(runAt, { allowed: true, reason: 'foreground-unavailable' }, 'unavailable');
      emitStatus();
      return 'skipped';
    }

    let frame: ObservationFramePayload;
    try {
      frame = await deps.capture();
    } catch (error) {
      if (runEpoch !== epoch) return 'skipped';
      const reason = mapCaptureError(error);
      if (reason === 'permission-denied') permission = 'denied';
      recordAudit(runAt, { allowed: true, reason }, 'unavailable');
      emitStatus();
      return 'failure';
    }
    if (runEpoch !== epoch) return 'skipped';
    permission = 'granted';

    const appLabel = foregroundAppLabel(foreground);
    const payload: ObservationAnalyzeRequest = {
      mode,
      frame,
      settings: observationPolicySettings(current),
      context: snapshot.context,
      ...(appLabel ? { fallback: { source: 'metadata' as const, appLabel } } : {}),
    };
    let analysis: ObservationAnalyzeTransportResult;
    try {
      analysis = await deps.analyze(payload);
    } catch {
      analysis = { ok: false, reason: 'channel-unavailable' };
    }
    if (runEpoch !== epoch) return 'skipped';
    if (!analysis.ok) {
      recordAudit(runAt, { allowed: true, reason: analysis.reason }, 'unavailable');
      emitStatus();
      return 'failure';
    }
    const { response } = analysis;
    recordAudit(
      response.audit.at,
      { allowed: response.audit.allowed, reason: response.audit.reason },
      response.audit.result,
      { provider: response.audit.provider, kind: response.audit.kind },
    );
    if (response.scene) lastScene = { scene: response.scene, expiresAt: runAt + OBSERVATION_SCENE_TTL_MS };
    emitStatus();
    return ANALYSIS_FAILURE_REASONS.has(response.audit.reason) || response.audit.result === 'invalid'
      ? 'failure'
      : 'success';
  };

  const clearData = (): void => { clearScene(); audit.clear(); };

  return {
    configure(raw) {
      const next = normalizeObservationSettings(raw);
      if (!next.enabled) {
        const hadState = scheduler.isArmed() || audit.size() > 0 || lastScene !== null ||
          userPaused || settings.enabled;
        scheduler.cancel();
        power.detach();
        epoch += 1;
        settings = next;
        userPaused = false;
        clearData();
        if (hadState) emitStatus();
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
      clearScene();
      if (!scheduler.isArmed()) scheduler.arm(observationIntervalMs(settings), () => execute('scheduled'));
      else scheduler.rearm(observationIntervalMs(settings));
      emitStatus();
      return getStatus();
    },
    pause() {
      userPaused = true;
      epoch += 1;
      power.detach();
      scheduler.pause();
      clearData();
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
      clearData();
      if (settings.enabled && scheduler.isArmed() && !userPaused) scheduler.resetSchedule();
      emitStatus();
      return getStatus();
    },
    async runOnce() {
      if (runOnceBusy || scheduler.isRunning()) return null;
      runOnceBusy = true;
      try {
        const outcome = await execute('user_once');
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
      userPaused = false;
      settings = { ...DISABLED_OBSERVATION_SETTINGS };
      clearData();
    },
  };
}
