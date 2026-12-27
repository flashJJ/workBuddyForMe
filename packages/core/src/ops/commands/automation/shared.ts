import { ApiError } from '@wbfm/shared/errors';
import { fail, fromError, str, strList, type Args } from '../helpers';

/** v7.61：日常代办命令共用参数读取/校验/差异工具（复用 commands/helpers） */

export type { Args };
export { fail, fromError, str, strList };

export function bool(args: Args, key: string): boolean | undefined {
  return typeof args[key] === 'boolean' ? args[key] : undefined;
}

export function num(args: Args, key: string): number | undefined {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

interface IssueLike {
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>;
}

export function issueMessage(error: IssueLike): string {
  const issue = error.issues[0];
  const path = issue?.path.map(String).join('.') ?? '';
  return `参数无效：${path ? `${path} ` : ''}${issue?.message ?? ''}`.trim();
}

/** zod 校验失败抛出 ApiError.validation，由外层 fromError 统一转 validation_error */
export function parseWith<T>(
  schema: { safeParse(input: unknown): { success: true; data: T } | { success: false; error: IssueLike } },
  input: unknown,
): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw ApiError.validation(issueMessage(parsed.error));
  return parsed.data;
}

export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: readonly string[],
): Array<{ field: string; before: unknown; after: unknown }> {
  return keys
    .filter((key) => after[key] !== undefined && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => ({ field: key, before: before[key] ?? null, after: after[key] }));
}
