import { describe, expect, it } from 'vitest';
import type { ApproachPhase, DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { TargetHighlightState } from '../target-highlight-contract';
import type { TargetHighlightOverlay } from '../target-highlight-overlay';
import {
  APPROACH_OVERLAY_LOW_CONFIDENCE,
  createApproachOverlayBridge,
  expandTargetHighlightMaskRect,
  resolveApproachOverlayState,
} from '../approach-overlay-bridge';
import {
  createFakeOverlay,
  geometry,
  makeCandidate,
  makeEvent,
  makeTarget,
} from './approach-overlay-bridge-fixtures';
describe('approach 目标框桥接：相位/几何纯映射', () => {
  it.each<ApproachPhase>(['looking', 'arrived', 'indicating'])(
    '指示相位 %s 生成严格几何状态', (phase) => {
      expect(resolveApproachOverlayState(makeEvent({ phase }), geometry)).toEqual({
        displayBoundsDip: { x: 0, y: 0, width: 1920, height: 1080 },
        targetRectDip: { x: 600, y: 300, width: 120, height: 80 },
        tone: 'default',
      });
    },
  );

  it('采集遮罩按外溢安全边距扩展（覆盖边框/光晕/角标）', () => {
    expect(expandTargetHighlightMaskRect({ x: 600, y: 300, width: 120, height: 80 })).toEqual({
      x: 576, y: 276, width: 168, height: 128,
    });
  });

  it.each<ApproachPhase>(['idle', 'approaching', 'stopped'])('非指示相位 %s 隐藏', (phase) => {
    expect(resolveApproachOverlayState(makeEvent({ phase }), geometry)).toBeNull();
  });

  it.each(['cleared', 'cancelled', 'target-expired', 'user-paused', 'meeting'])(
    '取消/过期/暂停（stopReason=%s）隐藏', (stopReason) => {
      expect(resolveApproachOverlayState(
        makeEvent({ phase: 'stopped', sessionId: null, stopReason }), geometry,
      )).toBeNull();
    },
  );

  it('缺会话 ID、缺目标或几何时隐藏', () => {
    expect(resolveApproachOverlayState(makeEvent({ sessionId: '   ' }), geometry)).toBeNull();
    expect(resolveApproachOverlayState(makeEvent({ target: null }), geometry)).toBeNull();
    expect(resolveApproachOverlayState(makeEvent(), null)).toBeNull();
  });

  it('多显示器按 displayId/geometryVersion/scaleFactor 解析目标屏 bounds', () => {
    const target = makeTarget({
      targetRect: {
        space: 'dipGlobal', x: 2000, y: -100, width: 300, height: 200,
        displayId: '2', scaleFactor: 1.5, geometryVersion: 2, observedAt: 0,
      },
    });
    const event = makeEvent({
      target, display: { displayId: '2', geometryVersion: 2, scaleFactor: 1.5 },
    });
    expect(resolveApproachOverlayState(event, geometry)).toEqual({
      displayBoundsDip: { x: 1920, y: -200, width: 2560, height: 1440 },
      targetRectDip: { x: 2000, y: -100, width: 300, height: 200 },
      tone: 'default',
    });
  });

  it('显示 ID/版本/缩放不匹配或目标坐标非 dipGlobal 时 fail-closed', () => {
    expect(resolveApproachOverlayState(
      makeEvent({ display: { displayId: '3', geometryVersion: 2, scaleFactor: 1 } }), geometry,
    )).toBeNull();
    expect(resolveApproachOverlayState(
      makeEvent({ display: { displayId: '1', geometryVersion: 2, scaleFactor: 1.5 } }), geometry,
    )).toBeNull();
    expect(resolveApproachOverlayState(makeEvent({ geometryVersion: 3 }), geometry)).toBeNull();
    expect(resolveApproachOverlayState(makeEvent(), { ...geometry, geometryVersion: 3 })).toBeNull();
    expect(resolveApproachOverlayState(
      makeEvent({ target: makeTarget({ targetRect: null }) }), geometry,
    )).toBeNull();
    expect(resolveApproachOverlayState(
      makeEvent({ target: makeTarget({ verificationState: 'stale' }) }), geometry,
    )).toBeNull();
    expect(resolveApproachOverlayState(
      makeEvent({ target: makeTarget({ targetRect: {
        space: 'dipGlobal', x: 10, y: 10, width: 20, height: 20,
        displayId: '2', scaleFactor: 1, geometryVersion: 2, observedAt: 0,
      } }) }), geometry,
    )).toBeNull();
  });

  it('多候选/低置信/待确认使用 uncertain 色调', () => {
    const ambiguous = makeEvent({
      candidates: [makeCandidate('c1', 'SECRET_LABEL_A'), makeCandidate('c2', 'SECRET_LABEL_B')],
    });
    expect(resolveApproachOverlayState(ambiguous, geometry)?.tone).toBe('uncertain');
    expect(resolveApproachOverlayState(
      makeEvent({ target: makeTarget({ confidence: APPROACH_OVERLAY_LOW_CONFIDENCE - 0.01 }) }), geometry,
    )?.tone).toBe('uncertain');
    expect(resolveApproachOverlayState(
      makeEvent({ target: makeTarget({ verificationState: 'needs_confirmation', actionable: false }) }), geometry,
    )?.tone).toBe('uncertain');
    expect(resolveApproachOverlayState(
      makeEvent({ target: makeTarget({ verificationState: 'unverified' }) }), geometry,
    )?.tone).toBe('uncertain');
    expect(resolveApproachOverlayState(
      makeEvent({ candidates: [makeCandidate('c1', 'ONLY')] }), geometry,
    )?.tone).toBe('default');
  });

  it('只透传纯几何与 tone，不携带标题/文本/路径/句柄/PID/候选标签', () => {
    const leakyTarget = {
      ...makeTarget(),
      title: 'SECRET_TITLE', text: 'SECRET_TEXT', path: 'SECRET_PATH', pid: 98765,
      targetRect: {
        space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
        displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 0, title: 'SECRET_RECT_TITLE',
      },
    } as unknown as SpatialTarget;
    const state = resolveApproachOverlayState(makeEvent({
      target: leakyTarget,
      candidates: [makeCandidate('c1', 'SECRET_LABEL_A'), makeCandidate('c2', 'SECRET_LABEL_B')],
    }), geometry);
    expect(state).not.toBeNull();
    expect(Object.keys(state!).sort()).toEqual(['displayBoundsDip', 'targetRectDip', 'tone']);
    expect(Object.keys(state!.displayBoundsDip).sort()).toEqual(['height', 'width', 'x', 'y']);
    expect(Object.keys(state!.targetRectDip).sort()).toEqual(['height', 'width', 'x', 'y']);
    const serialized = JSON.stringify(state);
    for (const secret of [
      'SECRET_TITLE', 'SECRET_TEXT', 'SECRET_PATH', 'SECRET_HANDLE', 'SECRET_LABEL', '98765',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });
});

describe('approach 目标框桥接：代际/生命周期/错误降级', () => {
  it('同步指示事件显示，旧 generation/旧窗口代际/非指示相位/无几何时隐藏', () => {
    const fake = createFakeOverlay();
    let current: DisplayGeometrySnapshot | null = geometry;
    const bridge = createApproachOverlayBridge({
      overlay: fake.overlay, getDisplayGeometry: () => current, log: () => {},
    });
    expect(bridge.sync(makeEvent({ generation: 2 }))).toBe(true);
    expect(bridge.isVisible()).toBe(true);
    expect(fake.updates.at(-1)).toMatchObject({ tone: 'default' });

    expect(bridge.sync(makeEvent({ generation: 1 }))).toBe(false);
    expect(fake.updates.at(-1)).toBeNull();
    expect(bridge.isVisible()).toBe(false);

    expect(bridge.sync(makeEvent({ generation: 5, windowGeneration: 2 }))).toBe(true);
    expect(bridge.isVisible()).toBe(true);
    expect(bridge.sync(makeEvent({ generation: 9, windowGeneration: 1 }))).toBe(false);
    expect(bridge.isVisible()).toBe(false);

    bridge.sync(makeEvent({ generation: 3, windowGeneration: 2, phase: 'approaching' }));
    expect(fake.updates.at(-1)).toBeNull();
    bridge.sync(makeEvent({ generation: 4, windowGeneration: 2, phase: 'stopped', sessionId: null }));
    expect(fake.updates.at(-1)).toBeNull();

    bridge.sync(makeEvent({ generation: 5, windowGeneration: 2 }));
    expect(bridge.isVisible()).toBe(true);
    current = null;
    bridge.sync(makeEvent({ generation: 6, windowGeneration: 2 }));
    expect(fake.updates.at(-1)).toBeNull();
  });

  it('clear 隐藏窗口、close 关闭；sync(null) 清空', () => {
    const fake = createFakeOverlay();
    const bridge = createApproachOverlayBridge({
      overlay: fake.overlay, getDisplayGeometry: () => geometry, log: () => {},
    });
    bridge.sync(makeEvent({ generation: 1 }));
    bridge.clear();
    expect(fake.counts.clear).toBe(1);
    expect(bridge.isVisible()).toBe(false);

    bridge.sync(makeEvent({ generation: 2 }));
    expect(bridge.sync(null)).toBe(false);
    expect(fake.updates.at(-1)).toBeNull();

    bridge.sync(makeEvent({ generation: 3 }));
    bridge.close();
    expect(fake.counts.close).toBe(1);
    expect(bridge.isVisible()).toBe(false);
  });

  it('几何读取或 overlay 方法抛错只记录不外抛，后续仍可恢复', () => {
    const errors: unknown[] = [];
    const updates: Array<TargetHighlightState | null> = [];
    let failUpdate = true;
    const overlay: TargetHighlightOverlay = {
      update(state) {
        updates.push(state);
        if (state !== null && failUpdate) throw new Error('update failed');
        return true;
      },
      clear() { throw new Error('clear failed'); },
      close() { throw new Error('close failed'); },
      isVisible() { throw new Error('visible failed'); },
    };
    let geometryThrows = true;
    const bridge = createApproachOverlayBridge({
      overlay,
      getDisplayGeometry: () => {
        if (geometryThrows) throw new Error('geometry failed');
        return geometry;
      },
      log: (_message, error) => { errors.push(error); },
    });
    expect(() => bridge.sync(makeEvent({ generation: 1 }))).not.toThrow();
    expect(updates.at(-1)).toBeNull();
    expect(errors.length).toBeGreaterThan(0);

    geometryThrows = false;
    expect(bridge.sync(makeEvent({ generation: 2 }))).toBe(false);
    expect(() => bridge.clear()).not.toThrow();
    expect(() => bridge.close()).not.toThrow();
    expect(bridge.isVisible()).toBe(false);

    failUpdate = false;
    expect(bridge.sync(makeEvent({ generation: 3 }))).toBe(true);
    expect(updates.at(-1)).toMatchObject({ tone: 'default' });
  });
});
