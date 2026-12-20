import { describe, expect, it } from 'vitest';
import type { MonitorGeometry } from '../../window-anchor-types';
import { planWindowEdgeTransition, type EdgeTransitionPlanInput } from '../transition';

const MONITOR: MonitorGeometry = {
  displayId: 'd1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
  scaleFactor: 1.5, workAreaDip: { x: 0, y: 0, width: 1920, height: 1200 }, geometryVersion: 1,
};

function base(overrides: Partial<EdgeTransitionPlanInput> = {}): EdgeTransitionPlanInput {
  return {
    currentBounds: { x: 100, y: 700, width: 270, height: 480 },
    petSize: { width: 270, height: 480 },
    target: {
      petRectDip: { x: 900, y: 120, width: 270, height: 480 },
      edge: 'top', displayId: 'd1', geometryVersion: 1,
    },
    currentDisplayId: 'd1',
    currentGeometryVersion: 1,
    monitor: MONITOR,
    canFade: false,
    ...overrides,
  };
}

describe('v7.11 Task 3：空间转场纯规划（TR-3.2）', () => {
  it('同屏可达：先水平到安全点，再 reposition 重定位；不生成垂直行走', () => {
    const plan = planWindowEdgeTransition(base());
    expect(plan).toMatchObject({
      status: 'planned', reason: null, mode: 'bottom-safe-point', targetEdge: 'top',
      targetPetRect: { x: 900, y: 120, width: 270, height: 480 },
    });
    expect(plan.steps).toEqual([
      { kind: 'walk-horizontal', to: { x: 900, y: 700 }, walkDirection: 1, usesFade: false },
      { kind: 'reposition', to: { x: 900, y: 120 }, walkDirection: 0, usesFade: false },
    ]);
    expect(plan.steps.filter((s) => s.kind === 'reposition').every((s) => s.walkDirection === 0)).toBe(true);

    const left = planWindowEdgeTransition(base({
      currentBounds: { x: 900, y: 700, width: 270, height: 480 },
      target: { petRectDip: { x: 200, y: 120, width: 270, height: 480 }, edge: 'left', displayId: 'd1', geometryVersion: 1 },
    }));
    expect(left.steps[0]).toEqual({
      kind: 'walk-horizontal', to: { x: 200, y: 700 }, walkDirection: -1, usesFade: false,
    });
  });

  it('同屏且路径目标夹回工作区安全边距内', () => {
    const plan = planWindowEdgeTransition(base({
      currentBounds: { x: -200, y: 10, width: 270, height: 480 },
      target: { petRectDip: { x: 8, y: 8, width: 270, height: 480 }, edge: 'top', displayId: 'd1', geometryVersion: 1 },
    }));
    expect(plan.status).toBe('planned');
    expect(plan.steps[0]).toMatchObject({ kind: 'walk-horizontal', to: { x: 8, y: 10 }, walkDirection: 0 });
    expect(plan.steps[1]).toMatchObject({ kind: 'reposition', to: { x: 8, y: 8 }, walkDirection: 0 });
  });

  it('跨显示/原点变化：可淡出时短暂淡出后重定位；不可淡出或无合法路径则取消', () => {
    const cross = base({
      target: { petRectDip: { x: 1900, y: 120, width: 270, height: 480 }, edge: 'top', displayId: 'd2', geometryVersion: 2 },
      canFade: true,
    });
    expect(planWindowEdgeTransition(cross)).toMatchObject({
      status: 'planned', mode: 'fade-reposition',
      steps: [{ kind: 'reposition', to: { x: 1900, y: 120 }, walkDirection: 0, usesFade: true }],
    });
    expect(planWindowEdgeTransition({ ...cross, canFade: false }))
      .toMatchObject({ status: 'cancelled', reason: 'display-changed', steps: [] });
    // 同显示但 geometryVersion 变化同样按显示原点变化处理
    expect(planWindowEdgeTransition(base({
      target: { petRectDip: { x: 900, y: 120, width: 270, height: 480 }, edge: 'top', displayId: 'd1', geometryVersion: 2 },
    }))).toMatchObject({ status: 'cancelled', reason: 'display-changed' });
  });

  it('目标过期/失效/落点越界/非法输入一律取消（不写窗）', () => {
    expect(planWindowEdgeTransition(base({ targetExpired: true, canFade: true })))
      .toMatchObject({ status: 'cancelled', reason: 'target-expired', steps: [] });
    expect(planWindowEdgeTransition(base({ targetValid: false })))
      .toMatchObject({ status: 'cancelled', reason: 'target-unavailable', steps: [] });
    expect(planWindowEdgeTransition(base({
      target: { petRectDip: { x: 1800, y: 120, width: 270, height: 480 }, edge: 'top', displayId: 'd1', geometryVersion: 1 },
    }))).toMatchObject({ status: 'cancelled', reason: 'path-unreachable', steps: [] });
    expect(planWindowEdgeTransition(base({ petSize: { width: 0, height: 480 } })))
      .toMatchObject({ status: 'cancelled', reason: 'invalid-input' });
    expect(planWindowEdgeTransition(base({ monitor: { ...MONITOR, scaleFactor: 0 } })))
      .toMatchObject({ status: 'cancelled', reason: 'invalid-input' });
    expect(planWindowEdgeTransition(base({
      target: { petRectDip: { x: 900, y: 120, width: 270, height: 480 }, edge: 'bottom' as never, displayId: 'd1', geometryVersion: 1 },
    }))).toMatchObject({ status: 'cancelled', reason: 'invalid-input' });
    expect(planWindowEdgeTransition(null as never)).toMatchObject({ status: 'cancelled', reason: 'invalid-input' });
  });
});
