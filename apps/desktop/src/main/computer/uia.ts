import type { UiaElement, UiaListArgs, UiaListResponse } from '@wbfm/shared/schemas';
import { createPowerShellRunner, type PowerShellRunner } from './ps';
import { UIA_LIST_SCRIPT } from './uia/uia-list-script';

export type UiaBridgeErrorCode =
  | 'uia_permission_denied'
  | 'uia_window_not_available'
  | 'uia_unavailable';

/** UIA 桥结构化错误：供控制通道映射 HTTP 状态与脱敏错误码。 */
export class UiaBridgeError extends Error {
  readonly code: UiaBridgeErrorCode;
  readonly status: number;
  constructor(code: UiaBridgeErrorCode) {
    super(code);
    this.name = 'UiaBridgeError';
    this.code = code;
    this.status = code === 'uia_permission_denied' ? 403
      : code === 'uia_window_not_available' ? 404 : 503;
  }
}

function mapUiaErrorCode(raw: unknown): UiaBridgeErrorCode {
  if (raw === 'permission_denied') return 'uia_permission_denied';
  if (raw === 'window_not_available') return 'uia_window_not_available';
  return 'uia_unavailable';
}

export interface UiaBridgeOptions {
  runner?: PowerShellRunner;
}

/** 枚举目标窗口（缺省前台窗口）的 UIA 控件清单 */
export async function listUiaElements(
  args: UiaListArgs,
  options: UiaBridgeOptions = {},
): Promise<UiaListResponse> {
  const runner = options.runner ?? createPowerShellRunner();
  const stdout = await runner(UIA_LIST_SCRIPT, [args.windowTitle ?? '', String(args.maxNodes), args.windowHandle ?? '']);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
  } catch {
    throw new UiaBridgeError('uia_unavailable');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.ok === false) {
    throw new UiaBridgeError(mapUiaErrorCode(parsed?.errorCode));
  }
  const rawElements = Array.isArray(parsed.elements)
    ? parsed.elements
    : (parsed.elements ? [parsed.elements] : []);
  // ConvertTo-Json 单元素时退化为对象而非数组，统一规整
  const elements = (rawElements as UiaElement[]).map((element) => ({
    ...element,
    windowHandle: element.windowHandle && element.windowHandle !== '0'
      ? element.windowHandle : (parsed.windowHandle as string | undefined) || args.windowHandle,
  }));
  return {
    windowTitle: typeof parsed.windowTitle === 'string' ? parsed.windowTitle : '',
    windowHandle: (parsed.windowHandle as string | undefined) || args.windowHandle,
    elements,
    totalNodes: typeof parsed.totalNodes === 'number' ? parsed.totalNodes : 0,
    truncated: parsed.truncated === true,
    ...(typeof parsed.customDrawn === 'boolean' ? { customDrawn: parsed.customDrawn } : {}),
    ...(typeof parsed.offscreenNodes === 'number' ? { offscreenNodes: parsed.offscreenNodes } : {}),
    ...(typeof parsed.virtualizedNodes === 'number' ? { virtualizedNodes: parsed.virtualizedNodes } : {}),
  };
}
