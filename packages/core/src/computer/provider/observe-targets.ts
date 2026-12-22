import {
  selectObservationWindow,
  selectUiaObservationElement,
  uiaElementObservationTarget,
  windowObservationTarget,
} from '../observation';
import {
  boundedTargetId,
  readUiaListPayload,
  readWindowListPayload,
  uiaCandidate,
  uiaObservationVerification,
  windowCandidate,
  type DesktopObservationOptions,
  type DesktopObservationQuery,
  type ObservationChannel,
  type Outcome,
} from '../observation-provider-support';

/**
 * v7.9 Task 2：只读窗口/UIA 目标解析（从 observation-provider 拆出守行数门禁）。
 * 仅负责通道读取、身份/前台复核与目标构建；授权门、代际登记与脱敏审计仍在 provider。
 */

export interface ObserveTargetContext {
  channel: ObservationChannel;
  maxCandidates: number;
  ttlMs: number;
}

export async function observeWindowTarget(
  ctx: ObserveTargetContext,
  query: Extract<DesktopObservationQuery, { kind: 'window' }>,
  options: DesktopObservationOptions,
  now: number,
  explicitTargetId?: string,
): Promise<Outcome> {
  const titleQuery = query.titleQuery?.trim() ?? '';
  if (!titleQuery) return { status: 'unavailable', reason: 'invalid-query' };
  const windows = readWindowListPayload(await ctx.channel.windowList(options.signal));
  if (!windows) return { status: 'unavailable', reason: 'invalid-response' };
  const plan = selectObservationWindow(windows, titleQuery, query.area);
  if (plan.status === 'needs_confirmation') {
    return { status: 'needs_confirmation', reason: plan.reason,
      candidates: plan.candidates.slice(0, ctx.maxCandidates).map(windowCandidate) };
  }
  if (plan.status === 'unavailable') return { status: 'unavailable', reason: plan.reason };
  const win = plan.window;
  if (!Number.isSafeInteger(win.processId) || (win.processId ?? 0) <= 0) {
    return { status: 'unavailable', reason: 'identity-missing' };
  }
  if (!win.spatialRect || win.spatialRect.space === 'image') return { status: 'unavailable', reason: 'rect-unverified' };
  const targetId = explicitTargetId ?? boundedTargetId('window', win.handle);
  const verified = win.isForeground === true;
  const ttlMs = options.ttlMs ?? ctx.ttlMs;
  return {
    status: 'unique',
    pending: {
      targetId,
      build: (generation) => windowObservationTarget(win, {
        targetId, generation, now, ttlMs, processId: win.processId,
        verificationState: verified ? 'verified' : 'unverified', confidence: verified ? 0.8 : 0.5,
      }),
      meta: { label: win.title.slice(0, 200) },
    },
  };
}

export async function observeUiaTarget(
  ctx: ObserveTargetContext,
  query: Extract<DesktopObservationQuery, { kind: 'uia-element' }>,
  options: DesktopObservationOptions,
  now: number,
  explicitTargetId?: string,
): Promise<Outcome> {
  const handle = query.windowHandle?.trim();
  const titleQuery = query.windowTitleQuery?.trim() ?? '';
  const maxNodes = query.maxNodes ?? 200;
  if ((!handle && !titleQuery) ||
      (query.name !== undefined && !query.name.trim()) ||
      (query.controlType !== undefined && !query.controlType.trim()) ||
      !Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 500 ||
      (handle !== undefined && (!/^\d{1,15}$/.test(handle) || Number(handle) <= 0))) {
    return { status: 'unavailable', reason: 'invalid-query' };
  }
  const windows = readWindowListPayload(await ctx.channel.windowList(options.signal));
  if (!windows) return { status: 'unavailable', reason: 'invalid-response' };
  let win;
  if (handle) {
    const match = windows.find((item) => item.handle === handle);
    if (!match) return { status: 'unavailable', reason: 'window-not-available' };
    win = match;
  } else {
    const plan = selectObservationWindow(windows, titleQuery, query.area);
    if (plan.status === 'needs_confirmation') {
      return { status: 'needs_confirmation', reason: plan.reason,
        candidates: plan.candidates.slice(0, ctx.maxCandidates).map(windowCandidate) };
    }
    if (plan.status === 'unavailable') return { status: 'unavailable', reason: plan.reason };
    win = plan.window;
  }
  if (!Number.isSafeInteger(win.processId) || (win.processId ?? 0) <= 0) {
    return { status: 'unavailable', reason: 'identity-missing' };
  }
  const payload = readUiaListPayload(
    await ctx.channel.uiaList({ windowHandle: win.handle, maxNodes }, options.signal));
  if (!payload) return { status: 'unavailable', reason: 'invalid-response' };
  if (payload.windowHandle === undefined || payload.windowHandle !== win.handle) {
    return { status: 'unavailable', reason: 'identity-mismatch' };
  }
  const plan = selectUiaObservationElement(payload.elements, {
    name: query.name, controlType: query.controlType, totalNodes: payload.totalNodes,
    ...(payload.truncated !== undefined ? { truncated: payload.truncated } : {}),
    ...(payload.customDrawn !== undefined ? { customDrawn: payload.customDrawn } : {}),
    ...(payload.offscreenNodes !== undefined ? { offscreenNodes: payload.offscreenNodes } : {}),
    ...(payload.virtualizedNodes !== undefined ? { virtualizedNodes: payload.virtualizedNodes } : {}),
    ...(query.area !== undefined ? { area: query.area } : {}),
  });
  if (plan.status !== 'unique') {
    return {
      status: plan.status, reason: plan.reason,
      candidates: plan.candidates.slice(0, ctx.maxCandidates).map(uiaCandidate),
    };
  }
  const element = plan.element;
  if (element.processId !== win.processId) return { status: 'unavailable', reason: 'identity-mismatch' };
  // 目标身份固定为根窗口 HWND + PID + RuntimeId；子控件自有 HWND 不改变根归属。
  const rootElement = { ...element, windowHandle: win.handle };
  const targetId = explicitTargetId ?? boundedTargetId('uia', `${win.handle}:${element.runtimeId}`);
  const verification = uiaObservationVerification(win.isForeground === true, element);
  const ttlMs = options.ttlMs ?? ctx.ttlMs;
  return {
    status: 'unique',
    pending: {
      targetId,
      build: (generation) => uiaElementObservationTarget(rootElement, {
        targetId, generation, now, ttlMs, ...verification,
      }),
      meta: {
        label: element.name.slice(0, 200),
        role: element.controlType.slice(0, 60),
      },
    },
  };
}
