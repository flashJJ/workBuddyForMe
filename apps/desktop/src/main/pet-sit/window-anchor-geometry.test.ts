import { describe, expect, it } from 'vitest';
import {
  ANCHOR_BUDGET_PROPOSAL,
  computeAnchorCandidates,
  evaluateWindowEligibility,
  normalizeWindowRect,
  physicalPointToDip,
  resolveAnchorBounds,
  type AnchorCandidateInput,
  type MonitorGeometry,
  type PhysicalWindowSnapshot,
} from './window-anchor-geometry';

const PRIMARY: MonitorGeometry = {
  displayId: 'DISPLAY1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
  scaleFactor: 1.25, workAreaDip: { x: 0, y: 0, width: 1600, height: 900 }, geometryVersion: 7,
};
const NEGATIVE: MonitorGeometry = {
  displayId: 'DISPLAY2', physicalOrigin: { x: -1920, y: 0 }, dipOrigin: { x: -1536, y: 0 },
  scaleFactor: 1.25, workAreaDip: { x: -1536, y: 0, width: 1536, height: 864 }, geometryVersion: 7,
};
const PET = { width: 270, height: 480 };

function snapshot(overrides: Partial<PhysicalWindowSnapshot> = {}): PhysicalWindowSnapshot {
  return {
    hwnd: 1001, pid: 4242, processPath: 'C:/Windows/System32/notepad.exe',
    visible: true, minimized: false, cloaked: false, toolWindow: false, noActivate: false,
    layered: false, dwmRect: { left: 100, top: 100, right: 1100, bottom: 800 },
    windowRect: { left: 93, top: 93, right: 1107, bottom: 807 },
    ...overrides,
  };
}

function candidateInput(overrides: Partial<AnchorCandidateInput> = {}): AnchorCandidateInput {
  return {
    hwnd: 2024,
    targetRectDip: { x: 200, y: 500, width: 800, height: 600 },
    petSize: PET,
    monitor: { ...PRIMARY, scaleFactor: 1, workAreaDip: { x: 0, y: 0, width: 1600, height: 900 } },
    ...overrides,
  };
}

describe('v7.11 Task 1：窗口锚点几何、资格与冻结建议（TR-1.1/TR-1.2/TR-1.5）', () => {
  it('物理/DIP 原点、负坐标、不同 DPI、DWM 优先与异常矩形', () => {
    expect(physicalPointToDip({ x: 125, y: 250 }, PRIMARY)).toEqual({ x: 100, y: 200 });
    // 负坐标副屏：物理 -1920 映射到 DIP -1536，原点偏移只减一次。
    expect(physicalPointToDip({ x: -1920, y: 0 }, NEGATIVE)).toEqual({ x: -1536, y: 0 });
    expect(physicalPointToDip({ x: -1680, y: 125 }, NEGATIVE)).toEqual({ x: -1344, y: 100 });
    for (const scale of [1, 1.5, 1.75]) {
      const monitor: MonitorGeometry = {
        ...PRIMARY, scaleFactor: scale, dipOrigin: { x: 0, y: 0 }, physicalOrigin: { x: 0, y: 0 },
      };
      expect(physicalPointToDip({ x: 100 * scale, y: 200 * scale }, monitor)).toEqual({ x: 100, y: 200 });
    }
    // DWM 扩展边框优先于 GetWindowRect。
    expect(normalizeWindowRect(snapshot(), PRIMARY)).toEqual({
      x: 80, y: 80, width: 800, height: 560,
    });
    // DWM 失败/异常时回落 GetWindowRect。
    expect(normalizeWindowRect(snapshot({ dwmRect: { left: 10, top: 10, right: 5, bottom: 20 } }), PRIMARY))
      .toEqual({ x: 74.4, y: 74.4, width: 811.2, height: 571.2 });
    expect(normalizeWindowRect({ dwmRect: null, windowRect: null }, PRIMARY)).toBeNull();
    expect(normalizeWindowRect({ dwmRect: { left: 0, top: 0, right: Number.NaN, bottom: 10 } }, PRIMARY))
      .toBeNull();
    expect(normalizeWindowRect(snapshot(), { ...PRIMARY, scaleFactor: 0 })).toBeNull();
    expect(normalizeWindowRect({ dwmRect: { left: -1600, top: 100, right: -800, bottom: 700 }, windowRect: null }, NEGATIVE))
      .toEqual({ x: -1280, y: 80, width: 640, height: 480 });
  });

  it('窗口资格排除矩阵：不可见/最小化/工具/NOACTIVATE/cloaked/自身/低透明/过小/身份不符', () => {
    const ctx = { ownPid: 1111 };
    const base = snapshot();
    expect(evaluateWindowEligibility(base, PRIMARY, ctx)).toEqual({
      eligible: true, rectDip: { x: 80, y: 80, width: 800, height: 560 },
    });
    const cases: Array<[Partial<PhysicalWindowSnapshot>, string]> = [
      [{ visible: false }, 'not-visible'],
      [{ minimized: true }, 'minimized'],
      [{ toolWindow: true }, 'tool-window'],
      [{ noActivate: true }, 'no-activate'],
      [{ cloaked: true }, 'cloaked'],
      [{ pid: 1111 }, 'own-process'],
      [{ layered: true, layeredAlpha: 128 }, 'low-alpha'],
      [{ dwmRect: { left: 100, top: 100, right: 160, bottom: 130 }, windowRect: null }, 'undersized'],
      [{ dwmRect: null, windowRect: { left: 10, top: 10, right: 10, bottom: 40 } }, 'invalid-rect'],
    ];
    for (const [patch, reason] of cases) {
      expect(evaluateWindowEligibility(snapshot(patch), PRIMARY, ctx)).toEqual({ eligible: false, reason });
    }
    expect(evaluateWindowEligibility(snapshot({ layered: true, layeredAlpha: 230 }), PRIMARY, ctx).eligible).toBe(true);
    expect(evaluateWindowEligibility(base, PRIMARY, { ownPid: 1111, expectedPid: 9999 }))
      .toEqual({ eligible: false, reason: 'identity-unverified' });
    expect(evaluateWindowEligibility(base, PRIMARY, {
      ownPid: 1111, expectedPid: 4242, expectedProcessPath: 'C:/other.exe',
    })).toEqual({ eligible: false, reason: 'identity-unverified' });
    expect(evaluateWindowEligibility(base, PRIMARY, {
      ownPid: 1111, expectedPid: 4242, expectedProcessPath: 'C:/Windows/System32/notepad.exe',
    }).eligible).toBe(true);
  });

  it('顶框候选：相对偏移/接触段/坐标版本确定且可重复，顶部空间不足或接触段过窄不生成', () => {
    const first = computeAnchorCandidates(candidateInput());
    expect(first).toHaveLength(1);
    expect(first[0]).toEqual({
      hwnd: 2024,
      edge: 'top',
      offsetDip: { x: 265, y: -480 },
      contactSegment: { start: 208, end: 992 },
      petRectDip: { x: 465, y: 20, width: 270, height: 480 },
      contactToleranceDip: 8,
      coordinateVersion: { displayId: 'DISPLAY1', scaleFactor: 1, geometryVersion: 7 },
    });
    expect(computeAnchorCandidates(candidateInput())).toEqual(first);
    // 顶部合法空间边界：y=484 → petY=4 合法（minTopSpace=4）；y=483 不合法。
    expect(computeAnchorCandidates(candidateInput({ targetRectDip: { x: 200, y: 484, width: 800, height: 600 } })))
      .toHaveLength(1);
    expect(computeAnchorCandidates(candidateInput({ targetRectDip: { x: 200, y: 483, width: 800, height: 600 } })))
      .toEqual([]);
    // 接触段过窄（宽度 40 → margin 后 24 < 48）不生成。
    expect(computeAnchorCandidates(candidateInput({
      targetRectDip: { x: 700, y: 500, width: 40, height: 600 },
    }))).toEqual([]);
    // 窄窗口但居中且可完整容纳角色：仍可生成。
    const narrow = computeAnchorCandidates(candidateInput({
      targetRectDip: { x: 700, y: 500, width: 100, height: 600 },
    }));
    expect(narrow[0]?.petRectDip).toEqual({ x: 615, y: 20, width: 270, height: 480 });
    // 自定义偏移夹回合法范围。
    const shifted = computeAnchorCandidates(candidateInput({ preferredOffsetDip: { x: 5000, y: 0 } }));
    expect(shifted[0]?.petRectDip.x).toBe(992 - 135);
  });

  it('排除区域（不可点击/标题栏按钮）切分接触段，仅从剩余合法段生成', () => {
    const result = computeAnchorCandidates(candidateInput({
      exclusionZonesDip: [{ x: 400, y: 480, width: 300, height: 40 }],
    }));
    expect(result).toHaveLength(1);
    expect(result[0]?.contactSegment).toEqual({ start: 208, end: 400 });
    expect(result[0]?.petRectDip).toEqual({ x: 265, y: 20, width: 270, height: 480 });
    expect(computeAnchorCandidates(candidateInput({
      exclusionZonesDip: [{ x: 208, y: 500, width: 784, height: 10 }],
    }))).toEqual([]);
  });

  it('侧边候选：左/右空间与垂直接触段确定；空间不足不生成', () => {
    const monitor = { ...PRIMARY, scaleFactor: 1, workAreaDip: { x: 0, y: 0, width: 1600, height: 900 } };
    const sides = computeAnchorCandidates(candidateInput({
      targetRectDip: { x: 400, y: 200, width: 500, height: 300 },
      monitor, includeSideEdges: true,
    }));
    expect(sides.map((item) => item.edge)).toEqual(['left', 'right']);
    expect(sides[0]).toMatchObject({
      offsetDip: { x: -270, y: -90 }, contactSegment: { start: 208, end: 492 },
      petRectDip: { x: 130, y: 110, width: 270, height: 480 },
    });
    expect(sides[1]).toMatchObject({
      offsetDip: { x: 500, y: -90 }, contactSegment: { start: 208, end: 492 },
      petRectDip: { x: 900, y: 110, width: 270, height: 480 },
    });
    // 左侧无空间时只生成右侧；右侧也无空间 → 空。
    const rightOnly = computeAnchorCandidates(candidateInput({
      targetRectDip: { x: 100, y: 200, width: 500, height: 300 },
      monitor, includeSideEdges: true,
    }));
    expect(rightOnly.map((item) => item.edge)).toEqual(['right']);
    expect(computeAnchorCandidates(candidateInput({
      targetRectDip: { x: 100, y: 200, width: 1300, height: 300 },
      monitor, includeSideEdges: true,
    }))).toEqual([]);
    // 垂直接触段被排除区截断后仍从剩余段取合法落点。
    const cut = computeAnchorCandidates(candidateInput({
      targetRectDip: { x: 400, y: 200, width: 500, height: 300 },
      monitor, includeSideEdges: true,
      exclusionZonesDip: [{ x: 380, y: 250, width: 40, height: 100 }],
    }));
    expect(cut[0]).toMatchObject({
      edge: 'left', contactSegment: { start: 350, end: 492 },
      petRectDip: { x: 130, y: 110, width: 270, height: 480 },
    });
  });

  it('目标移动/缩放后的落点重算：平移跟随、缩小夹回、失去顶部空间安全脱离', () => {
    const monitor = { ...PRIMARY, scaleFactor: 1, workAreaDip: { x: 0, y: 0, width: 1600, height: 900 } };
    const candidate = computeAnchorCandidates(candidateInput({ monitor }))[0]!;
    const moved = { x: 350, y: 560, width: 800, height: 600 };
    expect(resolveAnchorBounds(candidate, moved, monitor)).toEqual({
      x: 615, y: 80, width: 270, height: 480,
    });
    // 目标缩窄到 400：角色向左夹回，仍满足屏幕与接触段约束。
    const shrunk = { x: 200, y: 500, width: 400, height: 600 };
    const clamped = resolveAnchorBounds(candidate, shrunk, monitor);
    expect(clamped).toEqual({ x: 457, y: 20, width: 270, height: 480 });
    // 目标上移导致顶部空间不足 → null（调用方安全脱离）。
    expect(resolveAnchorBounds(candidate, { x: 200, y: 100, width: 800, height: 600 }, monitor))
      .toBeNull();
    // 目标缩到极窄 → null。
    expect(resolveAnchorBounds(candidate, { x: 700, y: 500, width: 40, height: 600 }, monitor))
      .toBeNull();
  });

  it('V711-R0-4：预算建议值在任何结果前冻结，2026-12-20 用户批准且阈值未被结果改写', () => {
    expect(ANCHOR_BUDGET_PROPOSAL).toMatchObject({
      contactToleranceDip: 8, maxCatchUpMs: 500, maxRetries: 2, lagThresholdDip: 32,
      minTopSpaceDip: 4, followIntervalMs: 50,
      resource: {
        cpuDeltaPpMax: 8, gpu3dDeltaPpMax: 5, frameIntervalP95MsMax: 45,
        heapDeltaMbMax: 48, timerCountMax: 2, setBoundsRateHzMax: 20,
      },
      approval: 'approved-product-tech', approvedAt: '2026-12-20',
    });
    expect(Object.isFrozen(ANCHOR_BUDGET_PROPOSAL)).toBe(true);
    expect(Object.isFrozen(ANCHOR_BUDGET_PROPOSAL.resource)).toBe(true);
  });
});
