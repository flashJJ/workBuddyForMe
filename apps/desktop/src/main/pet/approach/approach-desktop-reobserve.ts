/**
 * v7.9 Task 5/6 P2：desktop 只读 reobserve 默认 adapter。
 * 仅复用既有只读路由等价函数（windows/list、uia/list）与既有适配结果；不新增 UIA 脚本、
 * 不调用 focus/click/type/appLaunch/browser*，不跨进程开写路由，不依赖 core。
 */
import type {
  SpatialRect,
  UiaListArgs,
  UiaListResponse,
  WindowInfo,
  WindowListResponse,
} from '@wbfm/shared/schemas';
import type {
  ApproachReobserveFn,
  ApproachReobserveRequest,
  ApproachTargetObservation,
} from './approach-reobserve';

export interface DesktopApproachObservationSource {
  windowList(): Promise<WindowListResponse>;
  uiaList(args: UiaListArgs): Promise<UiaListResponse>;
}

function unavailable(reason: string, observedAt: number): ApproachTargetObservation {
  return { available: false, reason, observedAt };
}

function displayFromRect(rect: SpatialRect | null | undefined): ApproachTargetObservation['display'] {
  if (!rect) return null;
  return {
    displayId: rect.displayId,
    geometryVersion: rect.geometryVersion,
    scaleFactor: rect.scaleFactor,
  };
}

function errorReason(error: unknown): string {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  const message = error instanceof Error ? error.message : (typeof error === 'string' ? error : '');
  if (code === 'uia_window_not_available' || message.includes('uia_window_not_available') ||
      message.includes('window_not_available')) return 'window-not-available';
  if (code === 'uia_permission_denied' || message.includes('uia_permission_denied')) return 'permission-denied';
  return 'observation-failed';
}

function matchesUiaPath(expected: string, runtimeId: string | undefined): boolean {
  const id = typeof runtimeId === 'string' ? runtimeId.trim() : '';
  if (!id) return false;
  return expected === id || expected === `RuntimeId:${id}`;
}

function positivePid(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** 只读观察窗口/UIA 元素并返回最小结果；任一权限/身份/坐标缺失 fail-closed。 */
export function createDesktopApproachReobserver(
  source: DesktopApproachObservationSource,
): ApproachReobserveFn {
  return async (request: ApproachReobserveRequest): Promise<ApproachTargetObservation> => {
    const observedAt = request.now;
    const identity = request.target.providerIdentity;
    if (identity.provider !== 'uia') return unavailable('unsupported-provider', observedAt);
    if (!/^\d{1,15}$/.test(identity.windowHandle)) {
      return unavailable('invalid-window-handle', observedAt);
    }
    try {
      const windows = await source.windowList();
      if (!windows || !Array.isArray(windows.windows)) return unavailable('invalid-response', observedAt);
      const win: WindowInfo | undefined = windows.windows.find(
        (candidate) => String(candidate?.handle ?? '') === identity.windowHandle,
      );
      if (!win) return unavailable('window-not-available', observedAt);
      const windowPid = positivePid(win.processId);
      if (windowPid === null) return unavailable('identity-missing', observedAt);
      if (identity.uiaPath === 'window' && request.target.kind === 'window') {
        const rect = win.spatialRect ?? null;
        return {
          available: true,
          targetId: request.target.targetId,
          providerIdentity: {
            provider: 'uia', windowHandle: win.handle, processId: windowPid, uiaPath: 'window',
          },
          observationGeneration: request.target.observationGeneration,
          verificationState: win.isForeground === true ? 'verified' : 'unverified',
          confidence: win.isForeground === true ? 0.8 : 0.5,
          rect,
          display: displayFromRect(rect),
          observedAt,
          actionable: false,
        };
      }
      const payload = await source.uiaList({ windowHandle: identity.windowHandle, maxNodes: 500 });
      if (!payload || !Array.isArray(payload.elements)) return unavailable('invalid-response', observedAt);
      if (payload.windowHandle !== undefined && payload.windowHandle !== identity.windowHandle) {
        return unavailable('identity-mismatch', observedAt);
      }
      if (payload.customDrawn === true) return unavailable('custom-drawn', observedAt);
      if (payload.truncated === true) return unavailable('result-truncated', observedAt);
      const matches = payload.elements.filter((element) =>
        matchesUiaPath(identity.uiaPath, element.runtimeId));
      if (matches.length === 0) return unavailable('target-not-found', observedAt);
      if (matches.length > 1) return unavailable('ambiguous-identity', observedAt);
      const element = matches[0]!;
      if (element.windowHandle && element.windowHandle !== identity.windowHandle) {
        return unavailable('identity-mismatch', observedAt);
      }
      const elementPid = positivePid(element.processId);
      if (elementPid === null) return unavailable('identity-missing', observedAt);
      if (elementPid !== windowPid) return unavailable('identity-mismatch', observedAt);
      const occlusion = element.occlusion;
      const clearOcclusion = occlusion === undefined || occlusion === 'visible';
      const usable = element.isOffscreen !== true && element.virtualized !== true;
      const verified = win.isForeground === true && clearOcclusion && usable;
      const rect = element.spatialRect ?? null;
      return {
        available: true,
        targetId: request.target.targetId,
        providerIdentity: {
          provider: 'uia',
          windowHandle: win.handle,
          processId: elementPid,
          uiaPath: identity.uiaPath,
        },
        observationGeneration: request.target.observationGeneration,
        verificationState: verified ? 'verified' : 'unverified',
        ...(occlusion !== undefined ? { occlusion } : {}),
        confidence: verified ? 0.8 : 0.5,
        rect,
        display: displayFromRect(rect),
        observedAt,
        actionable: false,
      };
    } catch (error) {
      return unavailable(errorReason(error), observedAt);
    }
  };
}
