import {
  buildOpsManual,
  describeOpsCommand,
  findOpsCommand,
  listOpsCommands,
  OPS_COMMANDS,
  summarizeOpsCommand,
  validateOpsArgs,
  type WbfmOpsDescribeInput,
  type WbfmOpsExecuteInput,
  type WbfmOpsExplainInput,
  type WbfmOpsHelpInput,
  type WbfmOpsPreviewInput,
  type WbfmOpsResult,
  type WbfmOpsToolBridge,
} from '@wbfm/shared/ops';
import type { ServiceDeps } from '../services/base/deps';
import type { OpsConfirmOptions } from './confirm';
import { explainEffectiveConfig } from './explain';
import { runReadCommand } from './handlers';
import { executeOpsWrite, previewOpsWrite } from './write-protocol';

const READ_ONLY_NOTE = 'v7.56 仅开放只读诊断命令；写入/变更需由用户显式确认（v7.57+ 开放）';

export interface OpsExecuteContext {
  /** 调用来源（tool / internal / 后续 mcp/http） */
  source?: string;
  conversationId?: string | null;
}

export interface OpsRuntime {
  execute(commandId: string, rawArgs: unknown, context?: OpsExecuteContext): Promise<WbfmOpsResult>;
  preview(input: WbfmOpsPreviewInput, context?: OpsExecuteContext): Promise<WbfmOpsResult>;
  executeWrite(input: WbfmOpsExecuteInput, context?: OpsExecuteContext): Promise<WbfmOpsResult>;
  help(input: WbfmOpsHelpInput, context?: OpsExecuteContext): Promise<WbfmOpsResult>;
  describe(input: WbfmOpsDescribeInput, context?: OpsExecuteContext): Promise<WbfmOpsResult>;
  explain(input: WbfmOpsExplainInput, context?: OpsExecuteContext): Promise<WbfmOpsResult>;
  bridgeFor(conversationId?: string | null): WbfmOpsToolBridge;
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/** 审计骨架：只记录命令 id、来源与结果状态摘要，不落参数原文/密钥/敏感正文 */
function recordOpsAudit(
  deps: ServiceDeps,
  commandId: string,
  result: WbfmOpsResult,
  context?: OpsExecuteContext,
): void {
  deps.audit?.safeAppend({
    kind: 'ops_command',
    actor: 'agent',
    conversationId: context?.conversationId ?? null,
    tool: `ops:${commandId}`,
    decision: 'allow',
    reasonCode: result.ok ? 'ok' : (result.reason ?? 'error'),
    outcome: `source:${context?.source ?? 'internal'};status:${result.ok ? 'ok' : 'error'}`,
  });
}

export function createOpsRuntime(deps: ServiceDeps, confirmOptions: OpsConfirmOptions = {}): OpsRuntime {
  const finish = (
    commandId: string,
    result: WbfmOpsResult,
    context?: OpsExecuteContext,
  ): WbfmOpsResult => {
    recordOpsAudit(deps, commandId, result, context);
    return result;
  };

  const execute = async (
    commandId: string,
    rawArgs: unknown,
    context?: OpsExecuteContext,
  ): Promise<WbfmOpsResult> => {
    const command = findOpsCommand(commandId);
    if (!command) {
      return finish(commandId, { ok: false, commandId, reason: 'command_not_found', nextActions: ['调用 wbfm_help 查看可用命令，或 wbfm_describe 查看参数 schema'] }, context);
    }
    if (command.risk !== 'read') {
      return finish(command.id, { ok: false, commandId: command.id, reason: 'command_not_readonly', nextActions: ['写命令请先调用 wbfm_preview，再经用户确认后调用 wbfm_execute'] }, context);
    }
    const validationError = validateOpsArgs(command.paramsSchema, rawArgs ?? {});
    if (validationError) {
      return finish(command.id, { ok: false, commandId: command.id, reason: `invalid_args: ${validationError}`, nextActions: [`调用 wbfm_describe 查看 ${command.id} 的参数 schema`] }, context);
    }
    const args = asRecord(rawArgs);
    const result =
      command.id === 'capability.explain'
        ? explainEffectiveConfig(deps, {
            ...(stringField(args, 'conversationId') ? { conversationId: stringField(args, 'conversationId')! } : {}),
            ...(stringField(args, 'projectId') ? { projectId: stringField(args, 'projectId')! } : {}),
            ...(stringField(args, 'assistantId') ? { assistantId: stringField(args, 'assistantId')! } : {}),
          })
        : await runReadCommand(deps, command.id, args);
    return finish(command.id, { ...result, commandId: command.id, ...(result.card ? {} : { card: command.card }) }, context);
  };

  const preview = (input: WbfmOpsPreviewInput, context?: OpsExecuteContext) =>
    previewOpsWrite({ deps, options: confirmOptions, finish }, input, context);

  const executeWrite = (input: WbfmOpsExecuteInput, context?: OpsExecuteContext) =>
    executeOpsWrite({ deps, options: confirmOptions, finish }, input, context);

  const help = async (input: WbfmOpsHelpInput, context?: OpsExecuteContext): Promise<WbfmOpsResult> => {
    const commands = listOpsCommands(input);
    const result: WbfmOpsResult = {
      ok: true,
      commandId: 'wbfm_help',
      card: 'list',
      data: {
        items: commands.map(summarizeOpsCommand),
        total: commands.length,
        categories: [...new Set(OPS_COMMANDS.map((command) => command.category))],
        ...(input.query || input.category ? {} : { manual: buildOpsManual() }),
      },
      ...(commands.length === 0 ? { nextActions: ['放宽关键词，或调用 wbfm_help（不带参数）查看全部只读命令'] } : {}),
    };
    return finish('wbfm_help', result, context);
  };

  const describe = async (input: WbfmOpsDescribeInput, context?: OpsExecuteContext): Promise<WbfmOpsResult> => {
    const command = describeOpsCommand(input);
    if (!command) {
      return finish('wbfm_describe', { ok: false, commandId: 'wbfm_describe', reason: 'command_not_found', nextActions: ['调用 wbfm_help 查看可用命令'] }, context);
    }
    const result: WbfmOpsResult = {
      ok: true,
      commandId: 'wbfm_describe',
      card: 'describe',
      data: {
        ...command,
        readonly: command.risk === 'read',
        invoke:
          command.risk === 'read'
            ? { tool: 'wbfm_explain', arguments: { commandId: command.id, args: {} } }
            : {
                steps: [
                  { tool: 'wbfm_preview', arguments: { commandId: command.id, args: {} } },
                  { tool: 'wbfm_execute', note: '使用预览返回的一次性 confirmToken，经用户确认后调用' },
                ],
              },
        ...(command.risk === 'read' ? {} : { note: '写命令必须预览 → 用户确认 → 执行，参数变化需重新确认' }),
      },
    };
    return finish('wbfm_describe', result, context);
  };

  const explain = async (input: WbfmOpsExplainInput, context?: OpsExecuteContext): Promise<WbfmOpsResult> => {
    const commandId = input.commandId?.trim() || 'capability.explain';
    const command = findOpsCommand(commandId);
    if (!command) return execute(commandId, input.args ?? {}, context);
    const args = asRecord(input.args);
    if (command.id === 'capability.explain') {
      if (args.assistantId === undefined && input.assistantId) args.assistantId = input.assistantId;
      if (args.projectId === undefined && input.projectId) args.projectId = input.projectId;
      if (args.conversationId === undefined && input.conversationId) args.conversationId = input.conversationId;
    }
    return execute(command.id, args, context);
  };

  return {
    execute,
    preview,
    executeWrite,
    help,
    describe,
    explain,
    bridgeFor(conversationId = null): WbfmOpsToolBridge {
      const context: OpsExecuteContext = { source: 'tool', conversationId };
      return {
        help: (input) => help(input, context),
        describe: (input) => describe(input, context),
        explain: (input) => explain(input, context),
        preview: (input) => preview(input, context),
        execute: (input) => executeWrite(input, context),
      };
    },
  };
}

/** v7.56：为普通对话工具上下文注入的 Ops 桥（仅在 ops 会话启用） */
export function createOpsToolBridge(
  deps: ServiceDeps,
  options?: { conversationId?: string | null },
): WbfmOpsToolBridge {
  return createOpsRuntime(deps).bridgeFor(options?.conversationId ?? null);
}
