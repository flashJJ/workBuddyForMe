import {
  providerIdentitySchema,
  type BrowserObserveRequest,
  type BrowserObserveResponse,
  type ProviderIdentity,
  type UiaListArgs,
  type UiaListResponse,
  type WindowListResponse,
} from '@wbfm/shared/schemas';
import type { ComputerChannelClient } from '../../../computer/channel-client';
import type {
  ActionTargetReobservePort,
  ActionTargetReobserveRequest,
  ObservedActionTarget,
  TargetGuardFailureCode,
  TargetReobserveResult,
} from './action-target-types';

/**
 * v7.10 Task 3：从 v7.9 只读观察能力生成目标复核端口。
 * 只调用 windowList/uiaList/browserObserve（只读）；不调用 focus/click/type/appLaunch，
 * 不写 SpatialTargetRegistry（不递增 generation、不消耗写授权）。
 */

export interface UiaTargetReobserveSource {
  windowList(signal?: AbortSignal): Promise<WindowListResponse>;
  uiaList(args: UiaListArgs, signal?: AbortSignal): Promise<UiaListResponse>;
}

export interface BrowserTargetReobserveSource {
  browserObserve(args: BrowserObserveRequest, signal?: AbortSignal): Promise<BrowserObserveResponse>;
}

function fail(reasonCode: TargetGuardFailureCode, message?: string): TargetReobserveResult {
  return { ok: false, reasonCode, ...(message ? { message } : {}) };
}

function matchesUiaPath(expected: string, runtimeId: string | undefined): boolean {
  const id = typeof runtimeId === 'string' ? runtimeId.trim() : '';
  if (!id) return false;
  return expected === id || expected === `RuntimeId:${id}`;
}

function reobserveErrorReason(error: unknown): TargetGuardFailureCode {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (code === 'uia_window_not_available' || message.includes('uia_window_not_available') ||
      message.includes('window_not_available')) return 'WINDOW_NOT_AVAILABLE';
  if (code === 'uia_permission_denied' || message.includes('uia_permission_denied')) {
    return 'TARGET_RECHECK_INVALID';
  }
  return 'TARGET_RECHECK_UNAVAILABLE';
}

function identityKey(identity: ProviderIdentity): string {
  return JSON.stringify(identity);
}

/** 窗口/UIA 元素只读复核：仅调用 source.windowList + source.uiaList。 */
export function createUiaTargetReobservePort(
  source: UiaTargetReobserveSource,
): ActionTargetReobservePort {
  return async (request: ActionTargetReobserveRequest): Promise<TargetReobserveResult> => {
    const parsed = providerIdentitySchema.safeParse(request.providerIdentity);
    if (!parsed.success || parsed.data.provider !== 'uia') {
      return fail('UNSUPPORTED_PROVIDER', '目标身份不是 UIA provider');
    }
    const identity = parsed.data;
    const ttlMs = request.ttlMs ?? 10_000;
    try {
      const windows = await source.windowList(request.signal);
      if (!windows || !Array.isArray(windows.windows)) return fail('TARGET_RECHECK_INVALID');
      const win = windows.windows.find((item) => String(item?.handle ?? '') === identity.windowHandle);
      if (!win) return fail('WINDOW_NOT_AVAILABLE', '窗口已关闭或不可见');
      if (
        !Number.isSafeInteger(win.processId) ||
        (win.processId ?? 0) <= 0 ||
        win.processId !== identity.processId
      ) {
        return fail('TARGET_IDENTITY_MISMATCH', '窗口 PID 与目标身份不一致');
      }
      if (win.isMinimized === true) return fail('WINDOW_MINIMIZED', '窗口已最小化');
      const windowState = 'normal' as const;
      const baseWindow: Omit<ObservedActionTarget, 'kind' | 'rect' | 'verificationState'> = {
        providerIdentity: identity,
        visible: true,
        foreground: win.isForeground === true,
        windowState,
        observedAt: request.now,
        expiresAt: request.now + ttlMs,
      };
      if (identity.uiaPath === 'window' && request.targetKind === 'window') {
        return {
          ok: true,
          snapshot: {
            ...baseWindow,
            kind: 'window',
            verificationState: win.isForeground === true ? 'verified' : 'unverified',
            rect: win.spatialRect ?? null,
          },
        };
      }
      const payload = await source.uiaList(
        { windowHandle: identity.windowHandle, maxNodes: 500 },
        request.signal,
      );
      if (!payload || !Array.isArray(payload.elements)) return fail('TARGET_RECHECK_INVALID');
      if (payload.windowHandle !== undefined && payload.windowHandle !== identity.windowHandle) {
        return fail('TARGET_IDENTITY_MISMATCH', 'UIA 响应窗口与目标不一致');
      }
      if (payload.customDrawn === true) return fail('TARGET_NOT_VERIFIED', '自绘窗口无可靠语义控件');
      if (payload.truncated === true) return fail('TARGET_RECHECK_INVALID', 'UIA 结果被截断，无法确认唯一目标');
      const matches = payload.elements.filter((item) => matchesUiaPath(identity.uiaPath, item.runtimeId));
      if (matches.length === 0) return fail('TARGET_NOT_FOUND', '目标元素已不存在');
      if (matches.length > 1) return fail('TARGET_IDENTITY_MISMATCH', '目标运行时身份出现多个匹配');
      const element = matches[0]!;
      if (element.windowHandle && element.windowHandle !== identity.windowHandle) {
        return fail('TARGET_IDENTITY_MISMATCH', '元素窗口句柄与目标不一致');
      }
      if (
        !Number.isSafeInteger(element.processId) ||
        (element.processId ?? 0) <= 0 ||
        element.processId !== identity.processId
      ) {
        return fail('TARGET_IDENTITY_MISMATCH', '元素 PID 与目标不一致');
      }
      const usable = element.isOffscreen !== true && element.virtualized !== true;
      const occlusionClear = element.occlusion === undefined || element.occlusion === 'visible';
      const rect = element.spatialRect ?? null;
      const verified =
        win.isForeground === true && occlusionClear && usable &&
        rect !== null && rect.space !== 'image';
      return {
        ok: true,
        snapshot: {
          ...baseWindow,
          providerIdentity: {
            provider: 'uia',
            windowHandle: identity.windowHandle,
            processId: identity.processId,
            uiaPath: identity.uiaPath,
          },
          kind: request.targetKind,
          verificationState: verified ? 'verified' : 'unverified',
          rect,
          visible: usable,
          disabled: element.interactable === false,
          ...(element.occlusion !== undefined ? { occlusion: element.occlusion } : {}),
        },
      };
    } catch (error) {
      return fail(reobserveErrorReason(error));
    }
  };
}

/** 隔离浏览器 DOM/ARIA 只读复核：仅调用 source.browserObserve（不 click/type/navigate）。 */
export function createBrowserTargetReobservePort(
  source: BrowserTargetReobserveSource,
): ActionTargetReobservePort {
  return async (request: ActionTargetReobserveRequest): Promise<TargetReobserveResult> => {
    const parsed = providerIdentitySchema.safeParse(request.providerIdentity);
    if (!parsed.success || parsed.data.provider !== 'browser-dom') {
      return fail('UNSUPPORTED_PROVIDER', '目标身份不是 browser-dom provider');
    }
    const identity = parsed.data;
    const ttlMs = request.ttlMs ?? 10_000;
    try {
      const response = await source.browserObserve(
        { runId: identity.runId, maxElements: 200 },
        request.signal,
      );
      if (!response || response.ok !== true) return fail('TARGET_RECHECK_INVALID', '浏览器观察失败');
      if (response.frameId !== undefined && response.frameId !== identity.frameId) {
        return fail('DOM_NAVIGATED', '页面 frame 已变化');
      }
      if (
        response.pageGeneration !== undefined &&
        response.pageGeneration !== identity.pageGeneration
      ) {
        return fail('DOM_NAVIGATED', '页面已导航或 DOM 发生大变更');
      }
      const elements = Array.isArray(response.elements) ? response.elements : [];
      const element = elements.find((item) => item.elementRef === identity.elementRef);
      if (!element) return fail('ELEMENT_REF_INVALID', 'elementRef 已失效');
      const rect = element.spatialRect ?? null;
      const mapping = response.coordinateMapping;
      const usable = element.visible !== false;
      const verified =
        usable && element.disabled !== true && rect !== null && rect.space !== 'image' &&
        mapping === 'screen';
      return {
        ok: true,
        snapshot: {
          providerIdentity: { ...identity },
          kind: request.targetKind,
          verificationState: verified ? 'verified' : 'unverified',
          rect,
          visible: usable,
          disabled: element.disabled === true,
          // browserObserve 不提供窗口前台/遮挡建模；coordinateMapping=screen 仅在窗口可见且完整落在单屏时成立
          windowState: 'unknown',
          browser: {
            runId: identity.runId,
            frameId: response.frameId ?? identity.frameId,
            pageGeneration: response.pageGeneration ?? identity.pageGeneration,
            elementRef: element.elementRef,
            ...(response.scroll ? { scroll: { ...response.scroll } } : {}),
            ...(mapping ? { coordinateMapping: mapping } : {}),
          },
          observedAt: request.now,
          expiresAt: request.now + ttlMs,
        },
      };
    } catch {
      return fail('TARGET_RECHECK_UNAVAILABLE', '浏览器只读观察不可用');
    }
  };
}

export function sameProviderIdentity(a: ProviderIdentity, b: ProviderIdentity): boolean {
  return identityKey(a) === identityKey(b);
}

/** 从既有控制通道 client 构造只读复核端口（仅绑定三个只读方法，写能力不可达）。 */
export function createChannelTargetReobservePorts(
  client: Pick<ComputerChannelClient, 'windowList' | 'uiaList' | 'browserObserve'>,
): { uia: ActionTargetReobservePort; 'browser-dom': ActionTargetReobservePort } {
  return {
    uia: createUiaTargetReobservePort({
      windowList: (signal) => client.windowList(signal),
      uiaList: (args, signal) => client.uiaList(args, signal),
    }),
    'browser-dom': createBrowserTargetReobservePort({
      browserObserve: (args, signal) => client.browserObserve(args, signal),
    }),
  };
}
