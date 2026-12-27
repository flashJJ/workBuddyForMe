import { ApiError } from '@wbfm/shared/errors';
import type { WbfmOpsResult } from '@wbfm/shared/ops';

/** v7.58：写命令子模块共用的参数读取与结果构造 */

export type Args = Record<string, unknown>;

export function str(args: Args, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' ? value : undefined;
}

export function strList(args: Args, key: string): string[] | undefined {
  const value = args[key];
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

export function fail(commandId: string, reason: string, nextActions: string[]): WbfmOpsResult {
  return { ok: false, commandId, reason, nextActions, card: 'result' };
}

export function fromError(commandId: string, error: unknown): WbfmOpsResult {
  const message = error instanceof Error ? error.message : '执行失败';
  const invalid = error instanceof ApiError;
  return fail(
    commandId,
    `${invalid ? 'validation_error' : 'execution_error'}: ${message}`,
    invalid ? ['修正参数后重新调用 wbfm_preview 并请用户确认'] : ['稍后重试；若持续失败请查看审计或界面状态'],
  );
}
