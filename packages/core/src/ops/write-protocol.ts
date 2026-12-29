import {
  findOpsCommand,
  validateOpsArgs,
  type WbfmOpsExecuteInput,
  type WbfmOpsPreviewInput,
  type WbfmOpsResult,
} from '@wbfm/shared/ops';
import type { ServiceDeps } from '../services/base/deps';
import {
  consumeOpsConfirmToken,
  issueOpsConfirmToken,
  type OpsConfirmOptions,
} from './confirm';
import { previewWriteCommand, runWriteCommand } from './writes';

/** v7.57：写命令预览/执行协议（令牌、幂等、参数/会话绑定；不直接记录审计，由 runtime finish 审计） */

export interface OpsWriteContext {
  conversationId?: string | null;
}

export type OpsFinish = (
  commandId: string,
  result: WbfmOpsResult,
  context?: OpsWriteContext & { source?: string },
) => WbfmOpsResult;

/** 幂等结果缓存：带 TTL 与容量上限，避免长期运行无界增长 */
const IDEMPOTENT_RESULT_TTL_MS = 30 * 60 * 1000;
const MAX_IDEMPOTENT_RESULTS = 512;
interface IdempotentResultEntry {
  result: WbfmOpsResult;
  expiresAt: number;
}
const IDEMPOTENT_RESULTS = new Map<string, IdempotentResultEntry>();

function pruneIdempotentResults(now: number): void {
  for (const [key, entry] of IDEMPOTENT_RESULTS) {
    if (now >= entry.expiresAt) IDEMPOTENT_RESULTS.delete(key);
  }
  while (IDEMPOTENT_RESULTS.size >= MAX_IDEMPOTENT_RESULTS) {
    const oldest = IDEMPOTENT_RESULTS.keys().next().value;
    if (oldest === undefined) break;
    IDEMPOTENT_RESULTS.delete(oldest);
  }
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

export async function previewOpsWrite(
  params: { deps: ServiceDeps; options: OpsConfirmOptions; finish: OpsFinish },
  input: WbfmOpsPreviewInput,
  context?: OpsWriteContext & { source?: string },
): Promise<WbfmOpsResult> {
  const { deps, options, finish } = params;
  const commandId = input.commandId?.trim() ?? '';
  const command = findOpsCommand(commandId);
  if (!command) {
    return finish(commandId, { ok: false, commandId, reason: 'command_not_found', nextActions: ['调用 wbfm_help 查看可用命令'] }, context);
  }
  if (command.risk !== 'write' && command.risk !== 'preview') {
    return finish(command.id, { ok: false, commandId: command.id, reason: 'command_not_writable', nextActions: ['只读命令请调用 wbfm_explain（传 commandId 与 args）'] }, context);
  }
  const args = { ...asRecord(input.args), ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) };
  const validationError = validateOpsArgs(command.paramsSchema, args);
  if (validationError) {
    return finish(command.id, { ok: false, commandId: command.id, reason: `invalid_args: ${validationError}`, nextActions: [`调用 wbfm_describe 查看 ${command.id} 的参数 schema`] }, context);
  }
  const previewResult = previewWriteCommand(deps, command.id, args);
  if (previewResult.ok) {
    const { token, expiresAt } = issueOpsConfirmToken(
      { commandId: command.id, args, conversationId: context?.conversationId ?? null },
      options,
    );
    previewResult.data = { ...asRecord(previewResult.data), confirm: { required: true, token, expiresAt } };
    previewResult.card = 'preview';
  }
  return finish(command.id, previewResult, context);
}

export async function executeOpsWrite(
  params: { deps: ServiceDeps; options: OpsConfirmOptions; finish: OpsFinish },
  input: WbfmOpsExecuteInput,
  context?: OpsWriteContext & { source?: string },
): Promise<WbfmOpsResult> {
  const { deps, options, finish } = params;
  const commandId = input.commandId?.trim() ?? '';
  const command = findOpsCommand(commandId);
  if (!command) {
    return finish(commandId, { ok: false, commandId, reason: 'command_not_found', nextActions: ['调用 wbfm_help 查看可用命令'] }, context);
  }
  if (command.risk !== 'write' && command.risk !== 'preview') {
    return finish(command.id, { ok: false, commandId: command.id, reason: 'command_not_writable', nextActions: ['只读命令请调用 wbfm_explain（传 commandId 与 args）'] }, context);
  }
  const args = { ...asRecord(input.args), ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) };
  const validationError = validateOpsArgs(command.paramsSchema, args);
  if (validationError) {
    return finish(command.id, { ok: false, commandId: command.id, reason: `invalid_args: ${validationError}`, nextActions: [`调用 wbfm_describe 查看 ${command.id} 的参数 schema`] }, context);
  }
  const idemKey = stringField(args, 'idempotencyKey');
  const idemStorageKey = idemKey ? `${command.id}:${idemKey}` : null;
  const now = (options.now ?? Date.now)();
  if (idemStorageKey) {
    const cached = IDEMPOTENT_RESULTS.get(idemStorageKey);
    if (cached && now < cached.expiresAt) {
      return finish(command.id, { ...cached.result, data: { ...asRecord(cached.result.data), replayed: true } }, context);
    }
    if (cached) IDEMPOTENT_RESULTS.delete(idemStorageKey);
  }
  const check = consumeOpsConfirmToken(
    input.confirmToken,
    { commandId: command.id, args, conversationId: context?.conversationId ?? null },
    options,
  );
  if (!check.ok) {
    return finish(command.id, {
      ok: false,
      commandId: command.id,
      reason: check.reason,
      card: 'preview',
      nextActions: ['先调用 wbfm_preview 生成预览与一次性确认令牌，请用户确认后用同一参数调用 wbfm_execute'],
    }, context);
  }
  const result = await runWriteCommand(deps, command.id, args);
  const normalized: WbfmOpsResult = {
    ...result,
    commandId: command.id,
    ...(result.card ? {} : { card: 'result' }),
  };
  if (normalized.ok && idemStorageKey) {
    pruneIdempotentResults(now);
    IDEMPOTENT_RESULTS.set(idemStorageKey, {
      result: normalized,
      expiresAt: now + IDEMPOTENT_RESULT_TTL_MS,
    });
  }
  return finish(command.id, normalized, context);
}
