import { describe, expect, it, vi } from 'vitest';
import type {
  DisplayGeometrySnapshot, SpatialRect, SpatialTarget, UiaElement, UiaListArgs, UiaListResponse,
  WindowInfo, WindowListResponse,
} from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import { createDesktopApproachReobserver } from '../approach-desktop-reobserve';
import { checkApproachReobservation, type ApproachReobserveRequest } from '../approach-reobserve';

const GEOMETRY: DisplayGeometrySnapshot = {
  geometryVersion: 7, observedAt: 1_000, displays: [{
    displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, isPrimary: true,
    boundsPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
    workAreaPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
    boundsDip: { x: 0, y: 0, width: 1920, height: 1040 }, observedAt: 1_000,
  }],
};
const CTX: PetSpatialContext = {
  x: 100, y: 500, width: 271, height: 480,
  windowGeneration: 3, displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: 1_000,
};
const PHYSICAL_RECT: SpatialRect = {
  space: 'physicalGlobal', x: 900, y: 450, width: 180, height: 120,
  displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
};
const uiaIdentity = {
  provider: 'uia' as const, windowHandle: '10', processId: 42, uiaPath: 'RuntimeId:42.123',
};
const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: uiaIdentity,
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};
const request: ApproachReobserveRequest = {
  target, displayGeometry: GEOMETRY, windowGeneration: 3, sessionId: 'target-1@4:s1',
  epoch: 1, movementId: 'approach-3-1:s1', phase: 'pre-arrival', now: 1_200,
};

function win(patch: Partial<WindowInfo> = {}): WindowInfo {
  return {
    handle: '10', title: 'Fixture', processName: 'fixture', processId: 42,
    rect: { x: 0, y: 0, width: 800, height: 600 }, spatialRect: PHYSICAL_RECT, isForeground: true, ...patch,
  };
}

function element(patch: Partial<UiaElement> = {}): UiaElement {
  return {
    name: 'OK', controlType: 'Button', automationId: 'ok', runtimeId: '42.123',
    processId: 42, windowHandle: '10', rect: { x: 900, y: 450, width: 180, height: 120 },
    spatialRect: PHYSICAL_RECT, interactable: true, occlusion: 'visible', ...patch,
  };
}

function source(input: {
  windows?: WindowInfo[]; elements?: UiaElement[];
  payload?: Partial<UiaListResponse>; error?: unknown;
}) {
  const windowList = vi.fn(async (): Promise<WindowListResponse> => ({
    windows: input.windows ?? [win()],
  }));
  const uiaList = vi.fn(async (_args: UiaListArgs): Promise<UiaListResponse> => {
    if (input.error) throw input.error;
    return {
      windowTitle: 'Fixture', windowHandle: '10', elements: input.elements ?? [element()],
      totalNodes: (input.elements ?? [element()]).length, ...input.payload,
    };
  });
  return { windowList, uiaList };
}

describe('v7.9 desktop 只读 reobserve adapter', () => {
  it('UIA 元素：physicalGlobal rect 经既有 normalizeApproachTarget 校验匹配原 dipGlobal 目标', async () => {
    const s = source({});
    const reobserve = createDesktopApproachReobserver(s);
    const obs = await reobserve(request);
    expect(s.windowList).toHaveBeenCalledTimes(1);
    expect(s.uiaList).toHaveBeenCalledWith({ windowHandle: '10', maxNodes: 500 });
    expect(obs).toMatchObject({
      available: true, targetId: 'target-1', providerIdentity: target.providerIdentity,
      observationGeneration: 4, verificationState: 'verified', occlusion: 'visible',
      rect: PHYSICAL_RECT, display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 },
      observedAt: 1_200, actionable: false,
    });
    const checked = checkApproachReobservation({
      target, ctx: CTX, displayGeometry: GEOMETRY, observation: obs, now: 1_200,
    });
    expect(checked).toMatchObject({ ok: true });
  });

  it('支持原始 runtimeId 匹配；非前台/遮挡/离屏/虚拟化降级或失败', async () => {
    const rawTarget: SpatialTarget = {
      ...target, providerIdentity: { ...uiaIdentity, uiaPath: '42.123' },
    };
    const ok = createDesktopApproachReobserver(source({}));
    expect(await ok({ ...request, target: rawTarget })).toMatchObject({ available: true, verificationState: 'verified' });

    const background = createDesktopApproachReobserver(source({ windows: [win({ isForeground: false })] }));
    const bgObs = await background(request);
    expect(bgObs).toMatchObject({ available: true, verificationState: 'unverified' });
    expect(checkApproachReobservation({
      target, ctx: CTX, displayGeometry: GEOMETRY, observation: bgObs, now: 1_200,
    })).toEqual({ ok: false, reason: 'target-unverified' });

    const occluded = createDesktopApproachReobserver(source({ elements: [element({ occlusion: 'occluded' })] }));
    const occObs = await occluded(request);
    expect(occObs).toMatchObject({ available: true, occlusion: 'occluded', verificationState: 'unverified' });
    expect(checkApproachReobservation({
      target, ctx: CTX, displayGeometry: GEOMETRY, observation: occObs, now: 1_200,
    })).toEqual({ ok: false, reason: 'target-occluded' });

    for (const patch of [{ isOffscreen: true }, { virtualized: true }]) {
      const hidden = createDesktopApproachReobserver(source({ elements: [element(patch)] }));
      const hiddenObs = await hidden(request);
      expect(hiddenObs).toMatchObject({ available: true, verificationState: 'unverified' });
    }
  });

  it('窗口关闭/身份不一致/截断/自绘/缺失/异常 fail-closed', async () => {
    const closed = createDesktopApproachReobserver(source({ windows: [] }));
    expect(await closed(request)).toMatchObject({ available: false, reason: 'window-not-available' });

    const wrongPid = createDesktopApproachReobserver(source({ elements: [element({ processId: 43 })] }));
    expect(await wrongPid(request)).toMatchObject({ available: false, reason: 'identity-mismatch' });

    const childHandle = createDesktopApproachReobserver(source({ elements: [element({ windowHandle: '11' })] }));
    const childObs = await childHandle(request);
    expect(childObs).toMatchObject({
      available: true, verificationState: 'verified',
      providerIdentity: { provider: 'uia', windowHandle: '10', processId: 42, uiaPath: uiaIdentity.uiaPath },
    });
    expect(checkApproachReobservation({
      target, ctx: CTX, displayGeometry: GEOMETRY, observation: childObs, now: 1_200,
    })).toMatchObject({ ok: true });

    const missing = createDesktopApproachReobserver(source({ elements: [element({ runtimeId: '42.999' })] }));
    expect(await missing(request)).toMatchObject({ available: false, reason: 'target-not-found' });

    const custom = createDesktopApproachReobserver(source({ payload: { customDrawn: true }, elements: [] }));
    expect(await custom(request)).toMatchObject({ available: false, reason: 'custom-drawn' });

    const truncated = createDesktopApproachReobserver(source({ payload: { truncated: true } }));
    expect(await truncated(request)).toMatchObject({ available: false, reason: 'result-truncated' });

    const duplicate = createDesktopApproachReobserver(source({ elements: [element(), element()] }));
    expect(await duplicate(request)).toMatchObject({ available: false, reason: 'ambiguous-identity' });

    const thrown = createDesktopApproachReobserver(source({ error: { code: 'uia_window_not_available' } }));
    expect(await thrown(request)).toMatchObject({ available: false, reason: 'window-not-available' });

    const invalidHandle = createDesktopApproachReobserver(source({}));
    const invalidTarget: SpatialTarget = {
      ...target, providerIdentity: { ...uiaIdentity, windowHandle: '0xA' },
    };
    expect(await invalidHandle({ ...request, target: invalidTarget }))
      .toMatchObject({ available: false, reason: 'invalid-window-handle' });

    const unsupportedTarget: SpatialTarget = {
      ...target,
      providerIdentity: { provider: 'browser-dom', runId: 'r1', frameId: 'f1', elementRef: 'e1', pageGeneration: 1 },
    };
    const unsupported = await createDesktopApproachReobserver(source({}))({ ...request, target: unsupportedTarget });
    expect(unsupported).toMatchObject({ available: false, reason: 'unsupported-provider' });
  });

  it('窗口级目标仅只读 windowList，不调用 uiaList', async () => {
    const s = source({});
    const reobserve = createDesktopApproachReobserver(s);
    const windowTarget: SpatialTarget = {
      ...target, kind: 'window',
      providerIdentity: { provider: 'uia', windowHandle: '10', processId: 42, uiaPath: 'window' },
    };
    const obs = await reobserve({ ...request, target: windowTarget });
    expect(s.windowList).toHaveBeenCalledTimes(1);
    expect(s.uiaList).not.toHaveBeenCalled();
    expect(obs).toMatchObject({
      available: true, verificationState: 'verified', rect: PHYSICAL_RECT, actionable: false,
    });
    expect(checkApproachReobservation({
      target: windowTarget, ctx: CTX, displayGeometry: GEOMETRY, observation: obs, now: 1_200,
    })).toMatchObject({ ok: true });
  });
});
