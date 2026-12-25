/**
 * v7.8 Task 1：与 v7.5 scripts/avatar/locomotion-metrics.mjs 同口径的纯 TS 指标。
 * 输入为世界坐标脚点（已由 foot-trajectory 合成）；不接收本地脚旋转/局部坐标冒充世界滑移。
 */
import { clamp } from '@wbfm/shared';
import type { LocomotionSample, Vec3 } from './foot-trajectory';

export const LOCOMOTION_METRICS_SCHEMA = '7.8-locomotion-metrics-v1';
export interface LocomotionThresholds {
  maxGapMs: number;
  supportSpeedMps: number;
  contactHeightM: number;
  maxGroundPenetrationM: number;
  maxVerticalSpeedMps: number;
}
export interface FootMetrics {
  available: boolean;
  validSamples: number;
  supportSamples: number | null;
  stableSupportSamples: number | null;
  slippingSupportSamples: number | null;
  slipDistanceM: number | null;
  slipSpeedMedianMps: number | null;
  slipSpeedP95Mps: number | null;
  maxSlipSpeedMps: number | null;
  footHeightMedianM: number | null;
  footHeightP95M: number | null;
  groundingErrorMedianM: number | null;
  groundingErrorP95M: number | null;
}
export interface LocomotionMetricsReport {
  schema: typeof LOCOMOTION_METRICS_SCHEMA;
  samples: number;
  rootSpeedMedianMps: number | null;
  rootSpeedP95Mps: number | null;
  rootSpeedMaxMps: number | null;
  distanceM: number | null;
  averageSpeedMps: number | null;
  frameIntervalMedianMs: number | null;
  frameIntervalP95Ms: number | null;
  leftFoot: FootMetrics;
  rightFoot: FootMetrics;
}
const DEFAULTS: LocomotionThresholds = {
  maxGapMs: 250, supportSpeedMps: 0.12, contactHeightM: 0.06, maxGroundPenetrationM: 0.03, maxVerticalSpeedMps: 0.3,
};
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]!;
}
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
function distXZ(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
function thresholds(input: Partial<LocomotionThresholds> | undefined): LocomotionThresholds {
  const clampFinite = (value: unknown, fallback: number, min: number, max: number): number =>
    clamp(finite(value) ? value : fallback, min, max);
  return {
    maxGapMs: clampFinite(input?.maxGapMs, DEFAULTS.maxGapMs, 1, 250),
    supportSpeedMps: clampFinite(input?.supportSpeedMps, DEFAULTS.supportSpeedMps, 0.001, 5),
    contactHeightM: clampFinite(input?.contactHeightM, DEFAULTS.contactHeightM, 0.005, 0.5),
    maxGroundPenetrationM: clampFinite(
      input?.maxGroundPenetrationM,
      DEFAULTS.maxGroundPenetrationM,
      0,
      0.3,
    ),
    maxVerticalSpeedMps: clampFinite(
      input?.maxVerticalSpeedMps,
      DEFAULTS.maxVerticalSpeedMps,
      0.01,
      5,
    ),
  };
}
function emptyFoot(): FootMetrics {
  return {
    available: false, validSamples: 0, supportSamples: null, stableSupportSamples: null,
    slippingSupportSamples: null, slipDistanceM: null, slipSpeedMedianMps: null, slipSpeedP95Mps: null,
    maxSlipSpeedMps: null, footHeightMedianM: null, footHeightP95M: null,
    groundingErrorMedianM: null, groundingErrorP95M: null,
  };
}
function analyzeFoot(rows: Array<{ at: number; p: Vec3 | null }>, groundY: number, t: LocomotionThresholds): FootMetrics {
  const result = emptyFoot();
  const heights: number[] = [], supportHeights: number[] = [], errors: number[] = [], speeds: number[] = [], steps: number[] = [];
  let supportedCount = 0, stable = 0, slipping = 0, totalSlip = 0;
  let previous: { at: number; p: Vec3; supported: boolean } | null = null;
  for (const row of rows) {
    if (!row.p) { previous = null; continue; }
    result.validSamples += 1;
    const height = row.p.y - groundY;
    heights.push(height);
    const dtMs: number = previous && row.at > previous.at ? row.at - previous.at : 0;
    const connected: boolean = dtMs > 0 && dtMs <= t.maxGapMs;
    const speed: number | null = connected && previous ? distXZ(previous.p, row.p) / (dtMs / 1000) : null;
    const vertical: number | null = connected && previous ? (row.p.y - previous.p.y) / (dtMs / 1000) : null;
    const supported: boolean = height <= t.contactHeightM && height >= -t.maxGroundPenetrationM &&
      (vertical === null || Math.abs(vertical) <= t.maxVerticalSpeedMps);
    if (supported) {
      supportedCount += 1;
      if (speed !== null && speed <= t.supportSpeedMps) stable += 1;
      if (speed !== null && speed > t.supportSpeedMps) slipping += 1;
      supportHeights.push(height); errors.push(Math.abs(height));
      if (connected && previous?.supported && speed !== null) {
        const step = distXZ(previous.p, row.p);
        totalSlip += step; steps.push(step); speeds.push(speed);
      }
    }
    previous = { at: row.at, p: row.p, supported };
  }
  if (result.validSamples === 0) return result;
  return {
    available: true, validSamples: result.validSamples, supportSamples: supportedCount,
    stableSupportSamples: stable, slippingSupportSamples: slipping,
    slipDistanceM: steps.length > 0 ? totalSlip : null,
    slipSpeedMedianMps: median(speeds), slipSpeedP95Mps: percentile(speeds, 0.95),
    maxSlipSpeedMps: speeds.length > 0 ? Math.max(...speeds) : null,
    footHeightMedianM: median(heights), footHeightP95M: percentile(heights, 0.95),
    groundingErrorMedianM: median(errors), groundingErrorP95M: percentile(errors, 0.95),
  };
}
export function computeLocomotionMetrics(
  samples: LocomotionSample[],
  options: { groundY: number; thresholds?: Partial<LocomotionThresholds> },
): LocomotionMetricsReport {
  const t = thresholds(options.thresholds);
  const valid = samples.filter((s) => finite(s.atMs) && s.worldAvailable);
  const leftRows = valid.map((s) => ({ at: s.atMs, p: s.world.leftFoot }));
  const rightRows = valid.map((s) => ({ at: s.atMs, p: s.world.rightFoot }));
  const rootRows = valid.map((s) => ({ at: s.atMs, p: s.world.root }));
  const speeds: number[] = [], intervals: number[] = [];
  let distance = 0, movingMs = 0, complete = valid.length >= 2;
  for (let i = 1; i < valid.length; i += 1) {
    const dtMs = valid[i]!.atMs - valid[i - 1]!.atMs;
    if (dtMs <= 0 || dtMs > t.maxGapMs) { complete = false; continue; }
    intervals.push(dtMs);
    movingMs += dtMs;
    const a = rootRows[i - 1]!.p, b = rootRows[i]!.p;
    if (a && b) {
      const step = distXZ(a, b);
      speeds.push(step / (dtMs / 1000));
      distance += step;
    }
  }
  const durationMs = valid.length >= 2 ? valid[valid.length - 1]!.atMs - valid[0]!.atMs : 0;
  return {
    schema: LOCOMOTION_METRICS_SCHEMA, samples: valid.length,
    rootSpeedMedianMps: median(speeds), rootSpeedP95Mps: percentile(speeds, 0.95),
    rootSpeedMaxMps: speeds.length > 0 ? Math.max(...speeds) : null,
    distanceM: movingMs > 0 ? distance : null,
    averageSpeedMps: complete && durationMs > 0 ? distance / (durationMs / 1000) : null,
    frameIntervalMedianMs: median(intervals), frameIntervalP95Ms: percentile(intervals, 0.95),
    leftFoot: analyzeFoot(leftRows, options.groundY, t),
    rightFoot: analyzeFoot(rightRows, options.groundY, t),
  };
}
