/**
 * v7.67 M2/M3：单次观察执行器（授权门 → 采集 → 分析 → 场景/审计）。
 * 由 runtime 注入时钟/上下文/采集/分析回调；模块自身不依赖 Electron，便于单测。
 */
import {
  OBSERVATION_PAUSE_REASONS,
  evaluateObservationRequest,
  type ObservationAnalyzeRequest,
  type ObservationSceneSummary,
} from '@wbfm/shared/schemas';
import { mapCaptureError } from '../capture';
import {
  buildObservationContext,
  foregroundAppLabel,
  type ObservationPowerMonitorLike,
} from '../context';
import type {
  ObservationAuditKind,
  ObservationAuditResult,
  ObservationForegroundProbe,
  ObservationFramePayload,
  ObservationRuntimeSettings,
  ObservationTickOutcome,
} from '../contracts';
import { normalizeObservationSettings, observationPolicySettings } from '../settings';
import type { ObservationAnalyzeTransportResult } from '../transport';

const AUDIT_PROVIDER = 'observation-runtime';
const ANALYSIS_FAILURE_REASONS = new Set(['analysis-timeout', 'analysis-failed', 'invalid-output']);

export interface ObservationTickContext {
  now: () => number;
  idleSkipSec: number;
  monitor: ObservationPowerMonitorLike;
  probeForeground: () => Promise<ObservationForegroundProbe | null>;
  capture: () => Promise<ObservationFramePayload>;
  analyze: (payload: ObservationAnalyzeRequest) => Promise<ObservationAnalyzeTransportResult>;
  sensitiveProcessNames?: readonly string[];
  currentSettings: () => ObservationRuntimeSettings;
  currentEpoch: () => number;
  isUserPaused: () => boolean;
  powerState: () => { locked: boolean; sleeping: boolean };
  onObservingChange: (observing: boolean, runEpoch: number) => void;
  onPermission: (permission: 'granted' | 'denied') => void;
  onScene: (scene: ObservationSceneSummary, runAt: number, trigger: 'scheduled' | 'user_once') => void;
  onAudit: (
    at: number,
    decision: { allowed: boolean; reason: string },
    result: ObservationAuditResult,
    extra?: { provider?: string; kind?: ObservationAuditKind },
  ) => void;
  /** 暂停门/敏感/不可用结果：清本地场景 + 服务端短 TTL store + 通知渲染层失效 */
  invalidateScene: () => void;
  emitStatus: () => void;
}

export type ObservationTickRunner = (
  mode: 'scheduled' | 'user_once',
  overrideSettings?: ObservationRuntimeSettings,
) => Promise<ObservationTickOutcome>;

export function createObservationTick(ctx: ObservationTickContext): ObservationTickRunner {
  const idleSeconds = (): number => {
    try { return ctx.monitor.getSystemIdleTime(); } catch { return 0; }
  };
  const audit = (
    at: number,
    decision: { allowed: boolean; reason: string },
    result: ObservationAuditResult,
    extra?: { provider?: string; kind?: ObservationAuditKind },
  ): void => ctx.onAudit(at, decision, result, extra ?? { provider: AUDIT_PROVIDER, kind: 'screenshot' });

  return async (mode, overrideSettings) => {
    const runEpoch = ctx.currentEpoch();
    const runAt = ctx.now();
    // 空闲/授权拒绝等跳过路径发生在进入 observing 之前，不广播 observing=true，避免轻指示闪烁
    if (mode === 'scheduled' && idleSeconds() >= ctx.idleSkipSec) return 'skipped';
    const current = overrideSettings ? normalizeObservationSettings(overrideSettings) : ctx.currentSettings();
    let enteredObserving = false;
    try {
      let foreground: ObservationForegroundProbe | null = null;
      try {
        foreground = await ctx.probeForeground();
      } catch {
        foreground = null;
      }
      if (runEpoch !== ctx.currentEpoch()) return 'skipped';

      const snapshot = buildObservationContext({
        power: ctx.powerState(),
        privacy: current.privacy === true,
        userPaused: ctx.isUserPaused(),
        foreground,
        ...(ctx.sensitiveProcessNames ? { sensitiveProcessNames: ctx.sensitiveProcessNames } : {}),
      });
      const decision = evaluateObservationRequest({
        kind: 'screenshot',
        mode,
        settings: observationPolicySettings(current),
        context: snapshot.context,
      });
      if (!decision.allowed) {
        if (mode === 'user_once' ||
            (OBSERVATION_PAUSE_REASONS as readonly string[]).includes(decision.reason)) {
          ctx.invalidateScene();
        }
        audit(runAt, decision, 'unavailable');
        return 'skipped';
      }
      // 定时轮次拿不到前台矩形时保守跳过并记 unavailable；单次明确请求仍可执行
      if (mode === 'scheduled' && !snapshot.fullscreenKnown) {
        audit(runAt, { allowed: true, reason: 'foreground-unavailable' }, 'unavailable');
        return 'skipped';
      }

      // 真正开始采集/分析才进入观测态（observing 驱动桌宠“观察中”轻指示）
      ctx.onObservingChange(true, runEpoch);
      enteredObserving = true;
      ctx.emitStatus();

      let frame: ObservationFramePayload;
      try {
        frame = await ctx.capture();
      } catch (error) {
        if (runEpoch !== ctx.currentEpoch()) return 'skipped';
        const reason = mapCaptureError(error);
        if (reason === 'permission-denied') ctx.onPermission('denied');
        if (mode === 'user_once') ctx.invalidateScene();
        audit(runAt, { allowed: true, reason }, 'unavailable');
        return 'failure';
      }
      if (runEpoch !== ctx.currentEpoch()) return 'skipped';
      ctx.onPermission('granted');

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
        analysis = await ctx.analyze(payload);
      } catch {
        analysis = { ok: false, reason: 'channel-unavailable' };
      }
      if (runEpoch !== ctx.currentEpoch()) return 'skipped';
      if (!analysis.ok) {
        if (mode === 'user_once') ctx.invalidateScene();
        audit(runAt, { allowed: true, reason: analysis.reason }, 'unavailable');
        return 'failure';
      }
      const { response } = analysis;
      audit(
        response.audit.at,
        { allowed: response.audit.allowed, reason: response.audit.reason },
        response.audit.result,
        { provider: response.audit.provider, kind: response.audit.kind },
      );
      if (response.scene && !response.scene.sensitive) ctx.onScene(response.scene, runAt, mode);
      else ctx.invalidateScene();
      return ANALYSIS_FAILURE_REASONS.has(response.audit.reason) || response.audit.result === 'invalid'
        ? 'failure'
        : 'success';
    } finally {
      if (enteredObserving) {
        ctx.onObservingChange(false, runEpoch);
        ctx.emitStatus();
      }
    }
  };
}
