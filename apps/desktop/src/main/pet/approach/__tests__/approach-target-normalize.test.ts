import { describe, expect, it, vi } from 'vitest';
import {
  resolveApproachAnchor,
  type DisplayGeometrySnapshot,
  type SpatialTarget,
} from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import { normalizeApproachTarget, buildApproachBeginInput, isApproachTargetTravelSafe, isApproachTtlAllowed } from '../approach-context';
import { ApproachCoordinator } from '../approach-coordinator';

const CTX: PetSpatialContext = {
  x: 100, y: 500, width: 271, height: 480,
  windowGeneration: 3, displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: 1_000,
};
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const PET_SIZE = { width: 271, height: 480 };
const DISPLAY = {
  displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, isPrimary: true,
  boundsPhysical: { x: 0, y: 0, width: 1920, height: 1080 },
  workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1560 },
  boundsDip: { x: 0, y: 0, width: 1280, height: 720 }, observedAt: 1_000,
};
const GEOMETRY: DisplayGeometrySnapshot = {
  geometryVersion: 7, observedAt: 1_000, displays: [DISPLAY],
};
const physicalTarget: SpatialTarget = {
  targetId: 'physical-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'physicalGlobal', x: 900, y: 450, width: 180, height: 120,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};

describe('v7.9 approach 目标规范化', () => {
  it('真实 physicalGlobal 目标按同代际 DisplayGeometry 转 dipGlobal 后进入只读接近', () => {
    const normalized = normalizeApproachTarget(physicalTarget, GEOMETRY);
    expect(normalized.actionable).toBe(true);
    expect(normalized.targetRect).toMatchObject({
      space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
      displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7,
    });
    expect(resolveApproachAnchor(normalized, {
      display: {
        displayId: CTX.displayId, geometryVersion: CTX.geometryVersion,
        scaleFactor: CTX.scaleFactor, workAreaDip: WORK_AREA,
      },
      petSize: PET_SIZE, roamingAllowed: true, now: 2_000,
    }).status).toBe('reachable');
    expect(resolveApproachAnchor({ ...normalized, actionable: false }, {
      display: {
        displayId: CTX.displayId, geometryVersion: CTX.geometryVersion,
        scaleFactor: CTX.scaleFactor, workAreaDip: WORK_AREA,
      },
      petSize: PET_SIZE, roamingAllowed: true, now: 2_000,
    })).toMatchObject({ status: 'unavailable', reason: 'target-unverified' });
  });

  it('显示器/缩放/代际不匹配时保持原目标并由锚点解析 fail-closed', () => {
    const staleGeometry: DisplayGeometrySnapshot = {
      ...GEOMETRY, displays: [{ ...DISPLAY, geometryVersion: 6 }],
    };
    expect(normalizeApproachTarget(physicalTarget, staleGeometry).targetRect).toMatchObject({
      space: 'physicalGlobal', x: 900, y: 450,
    });
    const wrongScale = normalizeApproachTarget(physicalTarget, {
      ...GEOMETRY, displays: [{ ...DISPLAY, scaleFactor: 1 }],
    });
    expect(wrongScale.targetRect).toMatchObject({ space: 'physicalGlobal' });
    expect(resolveApproachAnchor(wrongScale, {
      display: {
        displayId: CTX.displayId, geometryVersion: CTX.geometryVersion,
        scaleFactor: CTX.scaleFactor, workAreaDip: WORK_AREA,
      },
      petSize: PET_SIZE, roamingAllowed: true, now: 2_000,
    })).toMatchObject({ status: 'unavailable', reason: 'target-unverified' });
    expect(normalizeApproachTarget(physicalTarget, null)).toBe(physicalTarget);
  });

  it('go 请求校验 actionable/显示器 bounds/TTL 上限；workArea 水平内缩 8 对齐漫游 clamp', () => {
    const begin = buildApproachBeginInput({
      input: { target: physicalTarget, roamingAllowed: true }, ctx: CTX,
      workArea: WORK_AREA, petSize: PET_SIZE, sequence: 1, now: 2_000, displayGeometry: GEOMETRY,
    });
    const beginTarget = begin.target as SpatialTarget;
    expect(begin.approach.display.workAreaDip).toEqual({ x: 8, y: 0, width: 1904, height: 1040 });
    expect(isApproachTargetTravelSafe(beginTarget, CTX, GEOMETRY)).toBe(true);
    expect(isApproachTargetTravelSafe({ ...beginTarget, actionable: false }, CTX, GEOMETRY)).toBe(false);
    expect(isApproachTtlAllowed({
      ...beginTarget, expiresAt: beginTarget.observedAt + 3_600_001,
    }, 2_000)).toBe(false);
    expect(isApproachTargetTravelSafe({
      ...beginTarget, targetRect: { ...beginTarget.targetRect!, x: 1900 },
    }, CTX, GEOMETRY)).toBe(false);
  });

  it('reset(model-change) 停止活动移动，旧到达回调不再驱动', () => {
    const stopMove = vi.fn();
    const startMove = vi.fn(() => true);
    const coordinator = new ApproachCoordinator({
      now: () => 2_000, setTimeout: (() => 1) as unknown as typeof setTimeout,
      clearTimeout: vi.fn() as unknown as typeof clearTimeout,
      getWindowGeneration: () => 3, getSpatialContext: () => CTX,
      getDisplayGeometry: () => GEOMETRY, getWorkArea: () => WORK_AREA,
      getPetSize: () => PET_SIZE,
      getWindow: () => ({ isDestroyed: () => false, getBounds: () => ({ x: 100, y: 500, width: 271, height: 480 }) }),
      getSignals: () => ({
        locked: false, suspended: false, fullscreen: false, meeting: false,
        presentation: false, onBattery: false, remoteSession: false,
      }),
      subscribeSignals: () => () => undefined, isPrivacyActive: () => false,
      startMove, stopMove, sendEvent: vi.fn(),
    });
    expect(coordinator.requestApproach({ target: physicalTarget, roamingAllowed: true })).toBe(true);
    coordinator.reset('model-change');
    expect(stopMove).toHaveBeenCalledWith('model-change');
    expect(coordinator.currentEvent()).toBeNull();
  });
});
