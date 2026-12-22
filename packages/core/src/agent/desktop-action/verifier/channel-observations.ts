/** 桌面动作只读验证通道观测（批次 22 从 channel-verifier.ts 外提，守 260 行预警） */
import {
  BROWSER_OBSERVE_MAX_ELEMENTS,
  BROWSER_READ_MAX_CHARS,
  DESKTOP_ACTION_DEFAULTS,
  type ActionRequest,
  type WindowInfo,
} from '@wbfm/shared/schemas';
import type { ComputerChannelClient } from '../../../computer/channel-client';
import type { PostActionExpectation, PostActionObservation } from '../types';

export type ReadOnlyDesktopVerifyChannel = Pick<
  ComputerChannelClient,
  'windowList' | 'browserObserve' | 'browserRead'
>;

export interface DesktopActionVerifyPlan {
  expectations: readonly PostActionExpectation[];
  /** 服务端可信观测选择提示（不来自模型/HTTP） */
  window?: { handle?: string; titleContains?: string; processId?: number };
  process?: { processId?: number; nameContains?: string };
  browser?: { runId?: string; maxChars?: number; maxElements?: number };
}

export type DesktopActionVerifyPlanResolver = (input: {
  actionRequest: ActionRequest;
  normalizedArgs: Readonly<Record<string, unknown>>;
}) => DesktopActionVerifyPlan | null;

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

async function readWindowList(channel: ReadOnlyDesktopVerifyChannel, signal?: AbortSignal): Promise<WindowInfo[] | null> {
  try {
    const response = await channel.windowList(signal);
    if (!response || !Array.isArray(response.windows)) return null;
    return response.windows;
  } catch {
    return null;
  }
}

function windowExpectation(
  expectations: readonly PostActionExpectation[],
): Extract<PostActionExpectation, { kind: 'window' }> | undefined {
  return expectations.find(
    (item): item is Extract<PostActionExpectation, { kind: 'window' }> => item.kind === 'window',
  );
}

export async function observeWindow(
  channel: ReadOnlyDesktopVerifyChannel,
  plan: DesktopActionVerifyPlan,
  expectations: readonly PostActionExpectation[],
  now: number,
  signal?: AbortSignal,
): Promise<PostActionObservation | null> {
  const windows = await readWindowList(channel, signal);
  if (!windows) return null;
  const exp = windowExpectation(expectations);
  const hasPlanHint =
    plan.window !== undefined &&
    (plan.window.handle !== undefined ||
      plan.window.titleContains !== undefined ||
      plan.window.processId !== undefined);
  const handle = hasPlanHint ? plan.window?.handle : exp?.handle;
  const titleContains = hasPlanHint ? plan.window?.titleContains : exp?.titleContains;
  const processId = hasPlanHint ? plan.window?.processId : exp?.processId;
  let candidates = windows;
  if (handle !== undefined) candidates = candidates.filter((item) => item.handle === handle);
  if (processId !== undefined) candidates = candidates.filter((item) => item.processId === processId);
  if (titleContains !== undefined) candidates = candidates.filter((item) => item.title.includes(titleContains));
  if (handle === undefined && processId === undefined && titleContains === undefined) {
    const foreground = windows.filter((item) => item.isForeground === true);
    candidates = foreground.length > 0 ? foreground : windows;
  }
  const win = candidates.find((item) => item.isForeground === true) ?? candidates[0];
  return {
    kind: 'window',
    observedAt: now,
    window: win
      ? {
          present: true,
          handle: win.handle,
          title: win.title,
          ...(win.processId !== undefined ? { processId: win.processId } : {}),
          foreground: win.isForeground === true,
        }
      : { present: false },
  };
}

export async function observeProcess(
  channel: ReadOnlyDesktopVerifyChannel,
  plan: DesktopActionVerifyPlan,
  expectations: readonly PostActionExpectation[],
  now: number,
  signal?: AbortSignal,
): Promise<PostActionObservation | null> {
  const windows = await readWindowList(channel, signal);
  if (!windows) return null;
  const exp = expectations.find(
    (item): item is Extract<PostActionExpectation, { kind: 'process' }> => item.kind === 'process',
  );
  const processId = plan.process?.processId ?? exp?.processId;
  const nameContains = plan.process?.nameContains ?? exp?.nameContains;
  if (processId === undefined && nameContains === undefined) return null;
  let candidates = windows;
  if (processId !== undefined) candidates = candidates.filter((item) => item.processId === processId);
  if (nameContains !== undefined) {
    // Windows 进程名大小写不敏感（Get-Process 可返回 Notepad，而参数常为 notepad）
    const needle = nameContains.toLowerCase();
    candidates = candidates.filter((item) => item.processName.toLowerCase().includes(needle));
  }
  const win = candidates[0];
  return {
    kind: 'process',
    observedAt: now,
    process: win
      ? {
          present: true,
          ...(win.processId !== undefined ? { processId: win.processId } : {}),
          name: win.processName,
        }
      : { present: false },
  };
}

export async function observeWeb(
  channel: ReadOnlyDesktopVerifyChannel,
  plan: DesktopActionVerifyPlan,
  actionRequest: ActionRequest,
  now: number,
  signal?: AbortSignal,
): Promise<PostActionObservation | null> {
  const webExpectations = plan.expectations.filter(
    (item): item is Extract<PostActionExpectation, { kind: 'web' }> => item.kind === 'web',
  );
  const needObserve = webExpectations.some(
    (item) =>
      item.domContains !== undefined ||
      item.errorHintAbsent !== undefined ||
      item.errorHintContains !== undefined,
  );
  const needRead = webExpectations.some(
    (item) =>
      item.textContains !== undefined ||
      item.titleContains !== undefined ||
      item.urlHash !== undefined ||
      item.domainContains !== undefined,
  );
  if (!needObserve && !needRead) return null;
  const runId = plan.browser?.runId ?? actionRequest.target.runId ?? actionRequest.runId;
  if (!runId) return null;
  const maxElements = clampInt(
    plan.browser?.maxElements,
    DESKTOP_ACTION_DEFAULTS.browserObserveMaxElements,
    1,
    BROWSER_OBSERVE_MAX_ELEMENTS,
  );
  const maxChars = clampInt(
    plan.browser?.maxChars,
    DESKTOP_ACTION_DEFAULTS.browserReadMaxChars,
    1,
    BROWSER_READ_MAX_CHARS,
  );
  const observePromise = needObserve
    ? channel.browserObserve({ runId, maxElements }, signal).then(
        (value) => ({ ok: true as const, value }),
        () => ({ ok: false as const }),
      )
    : Promise.resolve(null);
  const readPromise = needRead
    ? channel.browserRead({ runId, maxChars }, signal).then(
        (value) => ({ ok: true as const, value }),
        () => ({ ok: false as const }),
      )
    : Promise.resolve(null);
  const [observeRes, readRes] = await Promise.all([observePromise, readPromise]);
  const observe = observeRes && observeRes.ok && observeRes.value.ok === true ? observeRes.value : null;
  const read = readRes && readRes.ok && readRes.value.ok === true ? readRes.value : null;
  if (needObserve && !observe) return null;
  if (needRead && !read) return null;

  const elements = observe?.elements ?? [];
  const visible = elements.filter((item) => item.visible !== false);
  const domText = visible
    .map((item) => `[${item.role}] ${item.name || ''} ${item.textSummary || ''}`.trim())
    .join('\n');
  const alertTexts = visible
    .filter((item) => /alert|status/i.test(item.role))
    .map((item) => item.textSummary || item.name)
    .filter((item) => item.length > 0);
  const domain = read?.domain ?? observe?.domain;
  const urlHash = read?.urlHash ?? observe?.urlHash;
  return {
    kind: 'web',
    observedAt: now,
    ...(observe?.pageGeneration !== undefined
      ? { observationGeneration: observe.pageGeneration }
      : {}),
    web: {
      ...(domain ? { domain } : {}),
      ...(urlHash ? { urlHash } : {}),
      ...(read?.title ? { title: read.title } : {}),
      ...(read?.text !== undefined ? { text: read.text } : {}),
      ...(needObserve
        ? { domText, errorHint: alertTexts.length > 0 ? alertTexts.join(' ').slice(0, 500) : null }
        : {}),
    },
  };
}
