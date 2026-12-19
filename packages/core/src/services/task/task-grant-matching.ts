import type { ActionRisk } from '@wbfm/shared/schemas';

/** v7.10 Task 2：ActionBinding 授权记录契约与校验/复制/精确匹配纯函数。 */

export interface ActionGrantInput {
  grantId?: string;
  /** 对话/任务作用域（taskScope 或 runId） */
  scope: string;
  /** 执行后端：'builtin' | 'mcp:windows-mcp' 等；缺省 'builtin' */
  server?: string;
  toolName: string;
  actionId: string;
  mode: string;
  risk?: ActionRisk;
  targetId: string;
  targetGeneration: number;
  paths?: readonly string[];
  origin?: string;
  argsHash: string;
  policyVersion?: string;
  policyHash?: string;
  policyFingerprint?: string;
  runGeneration?: number;
  stopEpoch?: number;
  issuedAt?: number;
  expiresAt: number;
}

export interface ActionGrantRecord extends Omit<ActionGrantInput, 'grantId' | 'issuedAt' | 'server'> {
  grantId: string;
  server: string;
  issuedAt: number;
}

export interface ActionGrantQuery {
  scope: string;
  toolName: string;
  actionId: string;
  mode: string;
  targetId: string;
  targetGeneration: number;
  argsHash: string;
  paths?: readonly string[];
  origin?: string;
  now?: number;
  runGeneration?: number;
  stopEpoch?: number;
}

export function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`ActionGrant.${field} 必须为非空字符串`);
  }
  return value;
}

export function optionalInt(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`ActionGrant.${field} 必须为非负安全整数`);
  }
  return value;
}

export function normalizePaths(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) {
    throw new Error('ActionGrant.paths 必须为至多 20 项的路径数组');
  }
  return value.map((item) => requireString(item, 'paths[]'));
}

export function cloneRecord(record: ActionGrantRecord): ActionGrantRecord {
  const paths = record.paths ? Object.freeze([...record.paths]) : undefined;
  return Object.freeze({
    ...record,
    ...(paths !== undefined ? { paths } : {}),
  });
}

function samePaths(left?: readonly string[], right?: readonly string[]): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

export function matchesQuery(
  record: ActionGrantRecord,
  query: ActionGrantQuery,
  now: number,
): boolean {
  if (
    record.scope !== query.scope ||
    record.toolName !== query.toolName ||
    record.actionId !== query.actionId ||
    record.mode !== query.mode ||
    record.targetId !== query.targetId ||
    record.targetGeneration !== query.targetGeneration ||
    record.argsHash !== query.argsHash
  ) {
    return false;
  }
  if ((record.origin ?? null) !== (query.origin ?? null)) return false;
  if (!samePaths(record.paths, query.paths)) return false;
  if (
    query.runGeneration !== undefined &&
    record.runGeneration !== undefined &&
    record.runGeneration !== query.runGeneration
  ) {
    return false;
  }
  if (
    query.stopEpoch !== undefined &&
    record.stopEpoch !== undefined &&
    record.stopEpoch !== query.stopEpoch
  ) {
    return false;
  }
  return now < record.expiresAt;
}
