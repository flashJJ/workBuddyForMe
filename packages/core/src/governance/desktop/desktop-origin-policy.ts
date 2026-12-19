import type { AgentPolicy } from '@wbfm/shared/schemas';
import { matchesDomainRule } from '@wbfm/shared/schemas';

/**
 * v7.10 Task 1：浏览器工具 Origin/域名策略（纯函数）。
 * - browser_open 必须从 args.url 推导 http/https Origin，拒绝非 http(s)/非法 URL；
 * - 其余 browser 工具仅当调用方提供 origin 时校验（旧会话页面可由 Task 3 复核补充）；
 * - deny 优先；allow 非空时未命中拒绝；除 policy.domains 外叠加 browser_open 受信任注入的 allowDomains/denyDomains。
 */

export type OriginCheckFailureCode =
  | 'INVALID_ORIGIN'
  | 'DOMAIN_DENIED'
  | 'DOMAIN_NOT_ALLOWED'
  | 'INVALID_ARGS';

export type OriginCheckResult =
  | { ok: true; origin?: string; domain?: string }
  | { ok: false; reasonCode: OriginCheckFailureCode; matchedRule?: string };

interface ParsedOrigin {
  origin: string;
  domain: string;
}

function parseUrlOrigin(raw: string): ParsedOrigin | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const domain = url.hostname.toLowerCase();
    if (!domain) return null;
    return { origin: `${url.protocol}//${url.host}`.toLowerCase(), domain };
  } catch {
    return null;
  }
}

/** 接受完整 http(s) URL 或裸主机名（裸主机名按 https 归一，不允许路径/查询）。 */
function parseOriginInput(raw: string): ParsedOrigin | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes('://')) return parseUrlOrigin(trimmed);
  const hostOnly = /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(trimmed) || /^\[[0-9a-f:]+\](?::\d{1,5})?$/i.test(trimmed);
  if (!hostOnly) return null;
  return parseUrlOrigin(`https://${trimmed}`);
}

function stringRules(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const rules: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 200) return null;
    rules.push(item);
  }
  if (value.length > 100) return null;
  return rules;
}

export function evaluateBrowserOriginPolicy(
  toolName: string,
  args: Record<string, unknown>,
  inputOrigin: unknown,
  policy: AgentPolicy,
): OriginCheckResult {
  let parsed: ParsedOrigin | null = null;
  if (toolName === 'browser_open') {
    const url = args.url;
    if (typeof url !== 'string' || url.length === 0) {
      return { ok: false, reasonCode: 'INVALID_ORIGIN' };
    }
    parsed = parseUrlOrigin(url);
    if (parsed === null) return { ok: false, reasonCode: 'INVALID_ORIGIN' };
  } else if (typeof inputOrigin === 'string' && inputOrigin.trim().length > 0) {
    parsed = parseOriginInput(inputOrigin);
    if (parsed === null) return { ok: false, reasonCode: 'INVALID_ORIGIN' };
  } else {
    return { ok: true };
  }
  const active = parsed;

  const denyRules = [...policy.domains.deny];
  const allowRules = [...policy.domains.allow];
  if (toolName === 'browser_open') {
    if (Object.hasOwn(args, 'allowDomains')) {
      const rules = stringRules(args.allowDomains);
      if (rules === null) return { ok: false, reasonCode: 'INVALID_ARGS' };
      allowRules.push(...rules);
    }
    if (Object.hasOwn(args, 'denyDomains')) {
      const rules = stringRules(args.denyDomains);
      if (rules === null) return { ok: false, reasonCode: 'INVALID_ARGS' };
      denyRules.push(...rules);
    }
  }
  const denied = denyRules.find((rule) => matchesDomainRule(rule, active.domain));
  if (denied !== undefined) {
    return { ok: false, reasonCode: 'DOMAIN_DENIED', matchedRule: `domain:${denied}` };
  }
  if (
    allowRules.length > 0 &&
    !allowRules.some((rule) => matchesDomainRule(rule, active.domain))
  ) {
    return { ok: false, reasonCode: 'DOMAIN_NOT_ALLOWED' };
  }
  return { ok: true, origin: active.origin, domain: active.domain };
}
