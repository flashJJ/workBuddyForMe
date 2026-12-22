import { TRUSTED_ARG_FIELDS, findTrustedFieldPath } from '@wbfm/shared/schemas';

const TRUSTED_SET: ReadonlySet<string> = new Set<string>(TRUSTED_ARG_FIELDS);

/**
 * v7.10 Task 7：浏览器写路由的 canonical 体按 normalizeDesktopAction 单源合法携带受信任字段
 * （browser_open：runId/allowDomains/denyDomains；其余 browser 写：runId）；
 * 仅允许这些顶层字段，嵌套或其他受信任字段一律拒绝。
 */
const ROUTE_ALLOWED_TRUSTED_TOP_LEVEL: Readonly<Record<string, readonly string[]>> = {
  '/browser/open': ['runId', 'allowDomains', 'denyDomains'],
  '/browser/click': ['runId'],
  '/browser/type': ['runId'],
  '/browser/close': ['runId'],
};

export function hasDisallowedTrustedField(
  value: Record<string, unknown>,
  route: string,
): boolean {
  const allowed = ROUTE_ALLOWED_TRUSTED_TOP_LEVEL[route];
  if (!allowed || allowed.length === 0) return findTrustedFieldPath(value, TRUSTED_SET) !== null;
  const allowedSet = new Set(allowed);
  const rest: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!allowedSet.has(key)) rest[key] = item;
  }
  return findTrustedFieldPath(rest, TRUSTED_SET) !== null;
}
