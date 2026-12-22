import { canonicalJson } from '../base/canonical-json';
import { sha256Utf8 } from './desktop-action-hash';
import {
  DESKTOP_ACTION_META,
  type DesktopActionAccess,
  type DesktopActionToolName,
} from './desktop/action-meta';
export {
  DESKTOP_ACTION_META, DESKTOP_FLOW_BANNED_TOOLS, DESKTOP_READ_TOOL_NAMES, DESKTOP_WRITE_TOOL_NAMES,
  type DesktopActionAccess, type DesktopActionMeta, type DesktopActionReadToolName,
  type DesktopActionToolName, type DesktopActionWriteToolName,
} from './desktop/action-meta';
import {
  deepFreeze, findTrustedFieldPath, isPlainObject,
  parseStrictJsonObject, validateJsonTree,
} from './desktop-action-json';
import {
  DESKTOP_ACTION_DEFAULTS,
  TRUSTED_ARG_FIELD_SET,
} from './desktop-action/desktop-action-defaults';
import {
  consumedTrustedKeys,
  policyDomainsSchema,
  TOOL_ARG_SCHEMAS,
} from './desktop-action/desktop-action-schemas';

export { DESKTOP_ACTION_DEFAULTS, TRUSTED_ARG_FIELDS } from './desktop-action/desktop-action-defaults';

/**
 * v7.10 Task 0：桌面动作唯一规范化/默认值/严格校验来源（契约见 r1-design-closure §5）。
 * 所有桌面工具（含只读）统一经 normalizeDesktopAction；本文件保持浏览器可导入，不依赖 node:crypto。
 */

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
