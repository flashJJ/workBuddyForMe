import { describe, expect, it } from 'vitest';
import type {
  DisplayGeometrySnapshot,
  ImageMapping,
  ProviderIdentity,
  SpatialRect,
} from '@wbfm/shared/schemas';
import { evaluateActionTargetGuard } from '../action-target-guard';
import {
  DISPLAY_ID,
  GEOMETRY_VERSION,
  NOW,
  SCALE,
  dipRect,
  display,
  displaysSnapshot,
  makeBrowserObserved,
  makeBrowserTarget,
  makeObserved,
  makeTarget,
  physicalRect,
  browserIdentity,
  uiaIdentity,
} from './target-guard-fixtures';

const baseInput = {
  targetId: 'target-1',
  observationGeneration: 2,
  registeredTarget: makeTarget(),
  observed: makeObserved(),
  displays: displaysSnapshot,
  toolName: 'mouse_click',
  now: NOW,
};

describe('v7.10 Task 3 TR-3.1/TR-3.3：执行前目标复核纯函数', () => {
  it('物理/ DIP / 图像坐标按 v7.7 转换得到稳定物理中心，跨屏负坐标与 scaleFactor 一致', () => {
    const physical = evaluateActionTargetGuard(baseInput);
    expect(physical).toMatchObject({
      ok: true,
      provider: 'uia',
      observationGeneration: 2,
      rect: physicalRect,
      center: {
        space: 'physicalGlobal', x: -1760, y: 120, rawX: -1760, rawY: 120,
        displayId: DISPLAY_ID, geometryVersion: GEOMETRY_VERSION, scaleFactor: SCALE, snapshotGeneration: 2,
      },
    });
    const dipTarget = makeTarget({ targetRect: dipRect });
    const dip = evaluateActionTargetGuard({
      ...baseInput, registeredTarget: dipTarget, observed: makeObserved({ rect: dipRect }),
    });
    expect(dip).toMatchObject({
      ok: true,
      center: { x: -1760, y: 220, rawX: -1760, rawY: 220, displayId: DISPLAY_ID },
    });

    const imageDisplay: DisplayGeometrySnapshot = {
      geometryVersion: GEOMETRY_VERSION,
      observedAt: 1_000,
      displays: [{
        ...display,
        boundsPhysical: { x: 0, y: 0, width: 1000, height: 1000 },
        boundsDip: { x: 0, y: 0, width: 1000, height: 1000 },
        scaleFactor: 1,
      }],
    };
    const imageMapping: ImageMapping = {
      imageWidth: 500,
      imageHeight: 500,
      sourceRect: { x: 100, y: 50, width: 250, height: 250 },
      imageScale: 2,
      geometryVersion: GEOMETRY_VERSION,
    };
    const imageRect: SpatialRect = {
      space: 'image',
      x: 200,
      y: 200,
      width: 100,
      height: 100,
      displayId: DISPLAY_ID,
      scaleFactor: 1,
      geometryVersion: GEOMETRY_VERSION,
      observedAt: 1_000,
      imageWidth: 500,
      imageHeight: 500,
      sourceRect: imageMapping.sourceRect,
    };
    const imageTarget = makeTarget({ targetRect: imageRect });
    const image = evaluateActionTargetGuard({
      ...baseInput,
      registeredTarget: imageTarget,
      observed: makeObserved({ rect: imageRect }),
      displays: imageDisplay,
      imageMapping,
    });
    expect(image).toMatchObject({ ok: true, center: { x: 225, y: 175, displayId: DISPLAY_ID } });
  });

  it('目标过期/代际变化/未验证/身份不一致均拒绝', () => {
    expect(evaluateActionTargetGuard({ ...baseInput, observationGeneration: 1 }))
      .toMatchObject({ ok: false, reasonCode: 'TARGET_GENERATION_MISMATCH' });
    expect(evaluateActionTargetGuard({ ...baseInput, now: 10_000 }))
      .toMatchObject({ ok: false, reasonCode: 'TARGET_EXPIRED' });
    expect(evaluateActionTargetGuard({
      ...baseInput, observed: makeObserved({ expiresAt: NOW }),
    })).toMatchObject({ ok: false, reasonCode: 'TARGET_EXPIRED' });
    expect(evaluateActionTargetGuard({
      ...baseInput, registeredTarget: makeTarget({ verificationState: 'unverified' }),
    })).toMatchObject({ ok: false, reasonCode: 'TARGET_NOT_VERIFIED' });
    expect(evaluateActionTargetGuard({
      ...baseInput,
      observed: makeObserved({ providerIdentity: { ...uiaIdentity, processId: 99 } as ProviderIdentity }),
    })).toMatchObject({ ok: false, reasonCode: 'TARGET_IDENTITY_MISMATCH' });
    expect(evaluateActionTargetGuard({
      ...baseInput, registeredTarget: makeTarget({ targetRect: null }),
    })).toMatchObject({ ok: false, reasonCode: 'TARGET_RECT_MISSING' });
  });

  it('窗口关闭/最小化/非前台、不可见/禁用/遮挡均阻止输入；window_focus 允许后台但最小化仍拒绝', () => {
    expect(evaluateActionTargetGuard({ ...baseInput, observed: makeObserved({ windowState: 'closed' }) }))
      .toMatchObject({ ok: false, reasonCode: 'WINDOW_NOT_AVAILABLE' });
    expect(evaluateActionTargetGuard({ ...baseInput, observed: makeObserved({ windowState: 'minimized' }) }))
      .toMatchObject({ ok: false, reasonCode: 'WINDOW_MINIMIZED' });
    expect(evaluateActionTargetGuard({ ...baseInput, observed: makeObserved({ windowState: 'unknown' }) }))
      .toMatchObject({ ok: false, reasonCode: 'WINDOW_NOT_AVAILABLE' });
    expect(evaluateActionTargetGuard({ ...baseInput, observed: makeObserved({ foreground: false }) }))
      .toMatchObject({ ok: false, reasonCode: 'WINDOW_NOT_FOREGROUND' });
    expect(evaluateActionTargetGuard({
      ...baseInput, toolName: 'window_focus', observed: makeObserved({ foreground: false }),
    })).toMatchObject({ ok: true });
    expect(evaluateActionTargetGuard({
      ...baseInput, toolName: 'window_focus', observed: makeObserved({ windowState: 'minimized', foreground: false }),
    })).toMatchObject({ ok: false, reasonCode: 'WINDOW_MINIMIZED' });
    expect(evaluateActionTargetGuard({ ...baseInput, observed: makeObserved({ visible: false }) }))
      .toMatchObject({ ok: false, reasonCode: 'TARGET_NOT_VISIBLE' });
    expect(evaluateActionTargetGuard({ ...baseInput, observed: makeObserved({ disabled: true }) }))
      .toMatchObject({ ok: false, reasonCode: 'TARGET_DISABLED' });
    for (const occlusion of ['partial', 'occluded', 'unknown'] as const) {
      expect(evaluateActionTargetGuard({ ...baseInput, observed: makeObserved({ occlusion }) }))
        .toMatchObject({ ok: false, reasonCode: 'TARGET_OCCLUDED' });
    }
    expect(evaluateActionTargetGuard({ ...baseInput, observed: makeObserved({ occlusion: 'visible' }) }))
      .toMatchObject({ ok: true });
  });

  it('矩形移动/缩放、显示器变化、geometryVersion/scaleFactor 不匹配与旧几何均拒绝', () => {
    expect(evaluateActionTargetGuard({
      ...baseInput, observed: makeObserved({ rect: { ...physicalRect, x: -1795 } }),
    })).toMatchObject({ ok: false, reasonCode: 'TARGET_RECT_CHANGED' });
    expect(evaluateActionTargetGuard({
      ...baseInput, observed: makeObserved({ rect: { ...physicalRect, width: 81 } }),
    })).toMatchObject({ ok: false, reasonCode: 'TARGET_RECT_CHANGED' });
    expect(evaluateActionTargetGuard({
      ...baseInput, observed: makeObserved({ rect: { ...physicalRect, displayId: 'D2' } }),
    })).toMatchObject({ ok: false, reasonCode: 'DISPLAY_CHANGED' });
    expect(evaluateActionTargetGuard({
      ...baseInput, observed: makeObserved({ rect: { ...physicalRect, geometryVersion: 8 } }),
    })).toMatchObject({ ok: false, reasonCode: 'GEOMETRY_VERSION_MISMATCH' });
    expect(evaluateActionTargetGuard({
      ...baseInput, observed: makeObserved({ rect: { ...physicalRect, scaleFactor: 1.5 } }),
    })).toMatchObject({ ok: false, reasonCode: 'DISPLAY_SCALE_MISMATCH' });
    expect(evaluateActionTargetGuard({
      ...baseInput, displays: { ...displaysSnapshot, geometryVersion: 8 },
    })).toMatchObject({ ok: false, reasonCode: 'GEOMETRY_VERSION_MISMATCH' });
    expect(evaluateActionTargetGuard({
      ...baseInput, displays: { ...displaysSnapshot, displays: [{ ...display, scaleFactor: 1.5 }] },
    })).toMatchObject({ ok: false, reasonCode: 'DISPLAY_SCALE_MISMATCH' });
    expect(evaluateActionTargetGuard({
      ...baseInput, displays: { ...displaysSnapshot, displays: [{ ...display, displayId: 'D2' }] },
    })).toMatchObject({ ok: false, reasonCode: 'DISPLAY_CHANGED' });
    const dip = evaluateActionTargetGuard({
      ...baseInput,
      registeredTarget: makeTarget({ targetRect: dipRect }),
      observed: makeObserved({ rect: dipRect }),
      displays: null,
    });
    expect(dip).toMatchObject({ ok: false, reasonCode: 'DISPLAY_UNAVAILABLE' });
    const outside = evaluateActionTargetGuard({
      ...baseInput,
      observed: makeObserved({ rect: { ...physicalRect, x: 100, y: 100 } }),
      registeredTarget: makeTarget({ targetRect: { ...physicalRect, x: 100, y: 100 } }),
    });
    expect(outside).toMatchObject({ ok: false, reasonCode: 'OUTSIDE_DISPLAY' });
  });

  it('浏览器 DOM 目标：导航/DOM 大变更/元素失效阻止；image 坐标未绑定映射拒绝', () => {
    const browserBase = {
      targetId: 'target-b',
      observationGeneration: 2,
      registeredTarget: makeBrowserTarget(),
      observed: makeBrowserObserved(),
      displays: displaysSnapshot,
      toolName: 'browser_click',
      now: NOW,
    };
    expect(evaluateActionTargetGuard(browserBase)).toMatchObject({ ok: true, provider: 'browser-dom' });
    expect(evaluateActionTargetGuard({
      ...browserBase,
      observed: makeBrowserObserved({
        browser: { runId: 'run-1', frameId: 'frame-1', pageGeneration: 4, elementRef: 'el-5' },
      }),
    })).toMatchObject({ ok: false, reasonCode: 'DOM_NAVIGATED' });
    expect(evaluateActionTargetGuard({
      ...browserBase,
      registeredTarget: makeBrowserTarget({
        providerIdentity: { ...browserIdentity, elementRef: 'el-5' } as typeof browserIdentity,
      }),
      observed: makeBrowserObserved({
        browser: { runId: 'run-1', frameId: 'frame-1', pageGeneration: 3, elementRef: 'el-other' },
      }),
    })).toMatchObject({ ok: false, reasonCode: 'ELEMENT_REF_INVALID' });
    expect(evaluateActionTargetGuard({
      ...browserBase, observed: makeBrowserObserved({ browser: undefined }),
    })).toMatchObject({ ok: false, reasonCode: 'TARGET_RECHECK_INVALID' });
    expect(evaluateActionTargetGuard({
      ...browserBase, observed: makeBrowserObserved({ foreground: false }),
    })).toMatchObject({ ok: false, reasonCode: 'WINDOW_NOT_FOREGROUND' });
    const imageRect: SpatialRect = {
      ...physicalRect,
      space: 'image',
      imageWidth: 500,
      imageHeight: 500,
      sourceRect: { x: 0, y: 0, width: 100, height: 100 },
    };
    expect(evaluateActionTargetGuard({
      ...baseInput,
      registeredTarget: makeTarget({ targetRect: imageRect }),
      observed: makeObserved({ rect: imageRect }),
      imageMapping: null,
    })).toMatchObject({ ok: false, reasonCode: 'IMAGE_COORDINATES_UNBOUND' });
  });
});
