import { z } from 'zod';
import { canonicalJson } from '../base/canonical-json';
import {
  BROWSER_OBSERVE_DEFAULT_ELEMENTS,
  BROWSER_OBSERVE_MAX_ELEMENTS,
  BROWSER_READ_DEFAULT_CHARS,
  BROWSER_READ_MAX_CHARS,
  BROWSER_URL_MAX,
} from '../media/browser';
import { KEY_NAMES, MOUSE_BUTTONS, SCREEN_SNAPSHOT_SCOPES } from '../media/computer';
import { sha256Utf8 } from './desktop-action-hash';
import {
  deepFreeze, findTrustedFieldPath, hasLoneSurrogate, isPlainObject,
  parseStrictJsonObject, validateJsonTree,
} from './desktop-action-json';
/**
 * v7.10 Task 0：桌面动作唯一规范化/默认值/严格校验来源（契约见 r1-design-closure §5）。
 * 所有桌面工具（含只读）统一经 normalizeDesktopAction；本文件保持浏览器可导入，不依赖 node:crypto。
 */
/** 单一默认值来源：所有工具默认值只在此处声明一次。 */
export const DESKTOP_ACTION_DEFAULTS = Object.freeze({
  mouseClickButton: 'left', mouseClickDouble: false,
  mouseScrollDx: 0, mouseScrollDy: 0,
  appLaunchArgs: Object.freeze([] as string[]), browserTypeClear: false,
  browserReadMaxChars: BROWSER_READ_DEFAULT_CHARS, browserObserveMaxElements: BROWSER_OBSERVE_DEFAULT_ELEMENTS,
  browserOpenAllowDomains: Object.freeze([] as string[]), browserOpenDenyDomains: Object.freeze([] as string[]),
  screenSnapshotScope: 'fullscreen', uiaListMaxNodes: 200,
} as const);
/** 受信任字段 denylist（仅作用于不可信 rawArgs；出现即拒绝、不静默剥离）。 */
export const TRUSTED_ARG_FIELDS = Object.freeze([
  'grantId', 'ticketId', 'approved', 'approvedBy', 'observationGeneration', 'policyHash',
  'runGeneration', 'runId', 'callId', 'attemptId', 'stopEpoch', 'argsHash', 'bodyHash',
  'leaseUntil', 'allowDomains', 'denyDomains',
] as const);
const TRUSTED_ARG_FIELD_SET: ReadonlySet<string> = new Set<string>(TRUSTED_ARG_FIELDS);
/** 读/写桌面工具 → 路由（读工具 access=read/permission=read；写工具 access=write/permission=danger）。 */
const READ_TOOL_ROUTES = {
  screen_snapshot: '/screen/snapshot', window_list: '/windows/list', uia_list: '/uia/list',
  browser_read: '/browser/read', browser_snapshot: '/browser/snapshot', browser_observe: '/browser/observe',
} as const;
const WRITE_TOOL_ROUTES = {
  mouse_move: '/input/mouse-move', mouse_click: '/input/mouse-click', mouse_scroll: '/input/mouse-scroll',
  keyboard_type: '/input/keyboard-type', keyboard_press: '/input/keyboard-press', window_focus: '/windows/focus',
  app_launch: '/app/launch', browser_open: '/browser/open', browser_click: '/browser/click',
  browser_type: '/browser/type', browser_close: '/browser/close',
} as const;
export type DesktopActionReadToolName = keyof typeof READ_TOOL_ROUTES;
export type DesktopActionWriteToolName = keyof typeof WRITE_TOOL_ROUTES;
export type DesktopActionToolName = DesktopActionReadToolName | DesktopActionWriteToolName;
export type DesktopActionAccess = 'read' | 'write';
export interface DesktopActionMeta {
  readonly toolName: DesktopActionToolName;
  readonly route: string;
  readonly access: DesktopActionAccess;
  readonly permission: 'read' | 'danger';
}
function buildMeta(
  routes: Record<string, string>,
  access: DesktopActionAccess,
): Record<string, DesktopActionMeta> {
  const permission = access === 'read' ? ('read' as const) : ('danger' as const);
  const entries = Object.entries(routes).map(([toolName, route]) => [
    toolName,
    Object.freeze({ toolName: toolName as DesktopActionToolName, route, access, permission }),
  ]);
  return Object.fromEntries(entries) as Record<string, DesktopActionMeta>;
}
/** 17 个桌面工具的元数据（6 只读 + 11 写；写工具一律 danger）。 */
export const DESKTOP_ACTION_META: Readonly<Record<DesktopActionToolName, DesktopActionMeta>> =
  Object.freeze({
    ...buildMeta(READ_TOOL_ROUTES, 'read'),
    ...buildMeta(WRITE_TOOL_ROUTES, 'write'),
  }) as Record<DesktopActionToolName, DesktopActionMeta>;
/** 受信任上下文：仅 core 服务端构造；runId 仅 browser_* 消费，policyDomains 仅 browser_open 消费。 */
export interface DesktopTrustedContext {
  runId?: string;
  policyDomains?: { allow: string[]; deny: string[] };
}
export type DesktopActionErrorCode =
  | 'unknown_tool' | 'invalid_json' | 'duplicate_json_key'
  | 'invalid_args' | 'trusted_field_injected' | 'trusted_context_unconsumed';
export interface NormalizedDesktopAction {
  ok: true;
  toolName: DesktopActionToolName;
  route: string;
  access: DesktopActionAccess;
  permission: 'read' | 'danger';
  normalized: Readonly<Record<string, unknown>>;
  canonical: string;
  argsHash: string;
  bodyHash: string;
}
export interface DesktopActionFailure {
  ok: false;
  errorCode: DesktopActionErrorCode;
  message: string;
}
export type NormalizeDesktopActionResult = NormalizedDesktopAction | DesktopActionFailure;
/* ---------------- 严格 schema（.strict()、禁 coercion；默认值仅来自 DESKTOP_ACTION_DEFAULTS） ---------------- */
const COORD_LIMIT = 1_000_000;
const SCROLL_LIMIT = 100_000;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const safeInt = (min: number, max: number) =>
  z.number().refine((v) => Number.isSafeInteger(v) && v >= min && v <= max, {
    message: `必须是 ${min} 到 ${max} 之间的安全整数`,
  });
/** 文本字段：先拒绝 lone surrogate，再做 NFC，最后按 NFC 结果校验长度；不做 trim/lowercase。 */
const normalizedText = (max: number) =>
  z.string()
    .refine((v) => !hasLoneSurrogate(v), { message: '文本包含未配对的代理项（lone surrogate）' })
    .transform((v) => v.normalize('NFC'))
    .pipe(z.string().min(1).max(max));
const regionSchema = z.object({
  x: safeInt(0, MAX_SAFE), y: safeInt(0, MAX_SAFE),
  width: safeInt(1, MAX_SAFE), height: safeInt(1, MAX_SAFE),
}).strict();
const screenSnapshotArgsSchema = z.object({
  scope: z.enum(SCREEN_SNAPSHOT_SCOPES).default(DESKTOP_ACTION_DEFAULTS.screenSnapshotScope),
  region: regionSchema.optional(),
}).strict().refine((v) => v.scope !== 'region' || v.region !== undefined, {
  message: 'scope=region 时必须提供 region',
  path: ['region'],
});
const windowListArgsSchema = z.object({}).strict();
const windowHandleSchema = z.string().regex(/^\d{1,32}$/).refine((v) => {
  const parsed = Number(v);
  return Number.isSafeInteger(parsed) && parsed > 0;
}, 'windowHandle 必须是安全的正整数');
const uiaListArgsSchema = z.object({
  windowTitle: z.string().min(1).optional(), windowHandle: windowHandleSchema.optional(),
  maxNodes: safeInt(1, 500).default(DESKTOP_ACTION_DEFAULTS.uiaListMaxNodes),
}).strict();
const mouseMoveArgsSchema = z.object({
  x: safeInt(-COORD_LIMIT, COORD_LIMIT), y: safeInt(-COORD_LIMIT, COORD_LIMIT),
}).strict();
const mouseClickArgsSchema = z.object({
  x: safeInt(-COORD_LIMIT, COORD_LIMIT), y: safeInt(-COORD_LIMIT, COORD_LIMIT),
  button: z.enum(MOUSE_BUTTONS).default(DESKTOP_ACTION_DEFAULTS.mouseClickButton),
  double: z.boolean().default(DESKTOP_ACTION_DEFAULTS.mouseClickDouble),
}).strict();
const mouseScrollArgsSchema = z.object({
  dx: safeInt(-SCROLL_LIMIT, SCROLL_LIMIT).default(DESKTOP_ACTION_DEFAULTS.mouseScrollDx),
  dy: safeInt(-SCROLL_LIMIT, SCROLL_LIMIT).default(DESKTOP_ACTION_DEFAULTS.mouseScrollDy),
}).strict();
const keyboardTypeArgsSchema = z.object({ text: normalizedText(4000) }).strict();
const keyboardPressArgsSchema = z.object({
  keys: z.array(z.enum(KEY_NAMES)).min(1).max(5),
}).strict();
const windowFocusArgsSchema = z.object({
  title: z.string().min(1).optional(), handle: z.string().min(1).optional(),
}).strict().refine((v) => v.title !== undefined || v.handle !== undefined, {
  message: 'title 与 handle 至少提供一个',
  path: ['title'],
});
const appLaunchArgsSchema = z.object({
  target: z.string().min(1).max(260),
  args: z.array(z.string().max(260)).max(8).default(() => [...DESKTOP_ACTION_DEFAULTS.appLaunchArgs]),
}).strict();
const domainRulesSchema = z.array(z.string().max(200)).max(100);
const policyDomainsSchema = z.object({ allow: domainRulesSchema, deny: domainRulesSchema }).strict();
const browserOpenArgsSchema = z.object({ url: z.string().min(1).max(BROWSER_URL_MAX) }).strict();
const browserReadArgsSchema = z.object({
  maxChars: safeInt(1, BROWSER_READ_MAX_CHARS).default(DESKTOP_ACTION_DEFAULTS.browserReadMaxChars),
}).strict();
const browserSnapshotArgsSchema = z.object({}).strict();
const browserObserveArgsSchema = z.object({
  maxElements: safeInt(1, BROWSER_OBSERVE_MAX_ELEMENTS).default(
    DESKTOP_ACTION_DEFAULTS.browserObserveMaxElements,
  ),
}).strict();
const browserCloseArgsSchema = z.object({}).strict();
const browserClickArgsSchema = z.object({
  selector: z.string().min(1).max(500).optional(), text: z.string().min(1).max(500).optional(),
}).strict().refine((v) => v.selector !== undefined || v.text !== undefined, {
  message: 'selector 与 text 至少提供一个',
  path: ['selector'],
});
const browserTypeArgsSchema = z.object({
  selector: z.string().min(1).max(500).optional(), text: z.string().min(1).max(500).optional(),
  value: normalizedText(4000),
  clear: z.boolean().default(DESKTOP_ACTION_DEFAULTS.browserTypeClear),
}).strict().refine((v) => v.selector !== undefined || v.text !== undefined, {
  message: 'selector 与 text 至少提供一个',
  path: ['selector'],
});
const TOOL_ARG_SCHEMAS = {
  screen_snapshot: screenSnapshotArgsSchema, window_list: windowListArgsSchema, uia_list: uiaListArgsSchema,
  browser_read: browserReadArgsSchema, browser_snapshot: browserSnapshotArgsSchema, browser_observe: browserObserveArgsSchema,
  mouse_move: mouseMoveArgsSchema, mouse_click: mouseClickArgsSchema, mouse_scroll: mouseScrollArgsSchema,
  keyboard_type: keyboardTypeArgsSchema, keyboard_press: keyboardPressArgsSchema,
  window_focus: windowFocusArgsSchema, app_launch: appLaunchArgsSchema,
  browser_open: browserOpenArgsSchema, browser_click: browserClickArgsSchema,
  browser_type: browserTypeArgsSchema, browser_close: browserCloseArgsSchema,
} satisfies Record<DesktopActionToolName, z.ZodType>;
const BROWSER_RUN_ID_TOOLS: ReadonlySet<DesktopActionToolName> = new Set<DesktopActionToolName>([
  'browser_open', 'browser_read', 'browser_snapshot', 'browser_observe',
  'browser_click', 'browser_type', 'browser_close',
]);
/** 该工具 schema 声明且允许从 trustedContext 消费的字段。 */
function consumedTrustedKeys(toolName: DesktopActionToolName): readonly string[] {
  if (toolName === 'browser_open') return ['runId', 'policyDomains'];
  if (BROWSER_RUN_ID_TOOLS.has(toolName)) return ['runId'];
  return [];
}
function failure(errorCode: DesktopActionErrorCode, message: string): DesktopActionFailure {
  return { ok: false, errorCode, message };
}
function describeZodError(error: {
  issues: ReadonlyArray<{ path?: ReadonlyArray<PropertyKey>; message?: string }>;
}): string {
  const first = error.issues[0];
  if (first === undefined) return '参数校验失败';
  const path = (first.path ?? []).map((part) => String(part)).join('.');
  const message = first.message ?? '参数校验失败';
  return path === '' ? message : `${path}: ${message}`;
}
/**
 * 唯一桌面动作规范化入口。
 * rawArgs 来自模型/普通 HTTP/flow/subagent（不可信）；trustedContext 仅由 core 服务端构造。
 */
export function normalizeDesktopAction(
  toolName: string,
  rawArgs: unknown,
  trustedContext?: DesktopTrustedContext | null,
): NormalizeDesktopActionResult {
  const meta = typeof toolName === 'string' && Object.hasOwn(DESKTOP_ACTION_META, toolName)
    ? DESKTOP_ACTION_META[toolName as DesktopActionToolName]
    : undefined;
  if (meta === undefined) return failure('unknown_tool', `未知桌面工具：${String(toolName)}`);
  let raw: Record<string, unknown>;
  if (typeof rawArgs === 'string') {
    const parsedJson = parseStrictJsonObject(rawArgs);
    if (!parsedJson.ok) return failure(parsedJson.errorCode, parsedJson.message);
    raw = parsedJson.value;
  } else if (isPlainObject(rawArgs)) {
    raw = rawArgs;
  } else {
    return failure('invalid_args', '参数必须是 JSON 对象或 JSON 对象文本');
  }
  const injectedPath = findTrustedFieldPath(raw, TRUSTED_ARG_FIELD_SET);
  if (injectedPath !== null) {
    return failure('trusted_field_injected', `不可信参数中禁止出现受信任字段：${injectedPath}`);
  }
  const treeError = validateJsonTree(raw);
  if (treeError !== null) return failure('invalid_args', treeError);
  const consumed = consumedTrustedKeys(meta.toolName);
  let context: Record<string, unknown> = {};
  if (trustedContext !== undefined && trustedContext !== null) {
    if (!isPlainObject(trustedContext)) return failure('invalid_args', 'trustedContext 必须是普通对象');
    for (const key of Reflect.ownKeys(trustedContext)) {
      if (typeof key !== 'string' || !consumed.includes(key)) {
        return failure('trusted_context_unconsumed', `工具 ${meta.toolName} 不消费受信任字段：${String(key)}`);
      }
    }
    context = trustedContext;
  }
  const trustedFields: Record<string, unknown> = {};
  if (consumed.includes('runId')) {
    const runId = context.runId;
    if (typeof runId !== 'string' || runId.length < 1) {
      return failure('invalid_args', `工具 ${meta.toolName} 缺少受信任的 runId`);
    }
    trustedFields.runId = runId;
  }
  if (consumed.includes('policyDomains')) {
    let allowDomains: string[] = [...DESKTOP_ACTION_DEFAULTS.browserOpenAllowDomains];
    let denyDomains: string[] = [...DESKTOP_ACTION_DEFAULTS.browserOpenDenyDomains];
    const policyDomains = context.policyDomains;
    if (policyDomains !== undefined) {
      if (!isPlainObject(policyDomains)) return failure('invalid_args', 'policyDomains 必须是普通对象');
      const parsedDomains = policyDomainsSchema.safeParse(policyDomains);
      if (!parsedDomains.success) return failure('invalid_args', 'policyDomains 校验失败');
      allowDomains = [...parsedDomains.data.allow];
      denyDomains = [...parsedDomains.data.deny];
    }
    trustedFields.allowDomains = allowDomains;
    trustedFields.denyDomains = denyDomains;
  }
  const parsed = TOOL_ARG_SCHEMAS[meta.toolName].safeParse(raw);
  if (!parsed.success) return failure('invalid_args', describeZodError(parsed.error));
  const normalized = deepFreeze<Record<string, unknown>>({
    ...(parsed.data as Record<string, unknown>),
    ...trustedFields,
  });
  const canonical = canonicalJson(normalized);
  const argsHash = sha256Utf8(canonical);
  return {
    ok: true, toolName: meta.toolName, route: meta.route, access: meta.access,
    permission: meta.permission, normalized, canonical, argsHash, bodyHash: argsHash,
  };
}
