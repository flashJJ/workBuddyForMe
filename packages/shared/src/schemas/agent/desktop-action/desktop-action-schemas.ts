import { z } from 'zod';
import {
  DESKTOP_ACTION_APP_LAUNCH_ARGS_MAX,
  DESKTOP_ACTION_APP_LAUNCH_ARG_MAX_CHARS,
  DESKTOP_ACTION_DOMAIN_RULE_MAX_CHARS,
  DESKTOP_ACTION_DOMAIN_RULES_MAX,
} from '../../../constants';
import {
  BROWSER_OBSERVE_MAX_ELEMENTS,
  BROWSER_READ_MAX_CHARS,
  BROWSER_URL_MAX,
} from '../../media/browser';
import { KEY_NAMES, MOUSE_BUTTONS, SCREEN_SNAPSHOT_SCOPES } from '../../media/computer';
import { hasLoneSurrogate } from '../desktop-action-json';
import type { DesktopActionToolName } from '../desktop/action-meta';
import { DESKTOP_ACTION_DEFAULTS } from './desktop-action-defaults';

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
  target: z.string().min(1).max(DESKTOP_ACTION_APP_LAUNCH_ARG_MAX_CHARS),
  args: z.array(z.string().max(DESKTOP_ACTION_APP_LAUNCH_ARG_MAX_CHARS)).max(DESKTOP_ACTION_APP_LAUNCH_ARGS_MAX).default(() => [...DESKTOP_ACTION_DEFAULTS.appLaunchArgs]),
}).strict();
const domainRulesSchema = z.array(z.string().max(DESKTOP_ACTION_DOMAIN_RULE_MAX_CHARS)).max(DESKTOP_ACTION_DOMAIN_RULES_MAX);
export const policyDomainsSchema = z.object({ allow: domainRulesSchema, deny: domainRulesSchema }).strict();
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
export const TOOL_ARG_SCHEMAS = {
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
export function consumedTrustedKeys(toolName: DesktopActionToolName): readonly string[] {
  if (toolName === 'browser_open') return ['runId', 'policyDomains'];
  if (BROWSER_RUN_ID_TOOLS.has(toolName)) return ['runId'];
  return [];
}
