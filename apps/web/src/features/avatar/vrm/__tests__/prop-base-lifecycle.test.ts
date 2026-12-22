import { describe, expect, it } from 'vitest';
import {
  HOLD_POSE,
  MAX_IDENTITY_ERROR,
  baseError,
  handSnapshot,
  makeRig,
  maxQuaternionDelta,
  runE0,
  runE2,
} from './prop-hold/prop-base-lifecycle-fixtures';
describe('v7.7 TR-1.6 dev root yaw 注入', () => {
  it('同帧进入 rootYaw/delta/scene，清除回 0，非法拒绝', () => {
    const { scene, layer } = makeRig(); layer.setSleeping(true); const restHash = layer.restSummary.hash;
    expect(layer.setDevRootYaw(Number.NaN)).toBe(false); expect(layer.setDevRootYaw(7)).toBe(false);
    expect(layer.setDevRootYaw(0.35)).toBe(true);
    layer.advanceFrame(1 / 30); const frame = layer.freezeOrientation(0, 1 / 30, true);
    layer.applyHeadOverlay(0, true, 1 / 30, 1); layer.applyBodyIdle(0, 1 / 30, false, true);
    expect(frame.rootYaw).toBeCloseTo(0.35, 6); expect(frame.delta).toBeCloseTo(0.35, 6);
    expect(frame.effectiveBodyYaw).toBeCloseTo(0.35, 6); expect(scene.rotation.y).toBeCloseTo(0.35, 6); expect(layer.restSummary.hash).toBe(restHash);
    expect(layer.setDevRootYaw(null)).toBe(true); layer.advanceFrame(1 / 30);
    const next = layer.freezeOrientation(0, 1 / 30, true);
    layer.applyHeadOverlay(0, true, 1 / 30, 1); layer.applyBodyIdle(0, 1 / 30, false, true);
    expect(next.rootYaw).toBeCloseTo(0, 6); expect(scene.rotation.y).toBeCloseTo(0, 6);
  });
});

describe('E0 umbrella grip / Skeleton.base lifecycle', () => {
  it('control: repeating the same grip without recapturing base is idempotent', () => {
    const result = runE0(false);
    expect(result.repeatWithoutCapture).toBeLessThan(MAX_IDENTITY_ERROR);
  });

  it('E0-H1 invariant: scene capture in a held pose leaves REST and grip unchanged', () => {
    const result = runE0(true);
    expect(result.capturedBaseError).toBeLessThan(MAX_IDENTITY_ERROR);
    expect(result.gripDeltaAfterRecapture).toBeLessThan(MAX_IDENTITY_ERROR);
  });

  it('T9.4: non-fit capture (setChibi path) also keeps skeletal REST', () => {
    const { layer, runtime, bones, fingerNames } = makeRig();
    layer.applyPropHold(HOLD_POSE, 'right');
    const first = handSnapshot(bones, fingerNames);
    layer.captureBase(false);
    layer.applyPropHold(HOLD_POSE, 'right');
    expect(baseError(runtime, bones, fingerNames)).toBeLessThan(MAX_IDENTITY_ERROR);
    expect(maxQuaternionDelta(first, bones)).toBeLessThan(MAX_IDENTITY_ERROR);
  });
});

describe('E2 camera refit → captureBaseScale → next grip', () => {
  it('E2-H1 invariant: wide→close→wide refits leave REST and grip unchanged', () => {
    const rounds = runE2();
    expect(rounds).toHaveLength(3);
    for (const round of rounds) {
      expect(Number(round.fitCount)).toBeGreaterThan(0);
      expect(Number(round.baseBefore)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.baseAfter)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.baseStep)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.afterFit)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.afterGrip)).toBeLessThan(MAX_IDENTITY_ERROR);
      expect(Number(round.cumulativeGrip)).toBeLessThan(MAX_IDENTITY_ERROR);
    }
  });
});
