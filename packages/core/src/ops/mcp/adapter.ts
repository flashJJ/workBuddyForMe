import { createSettingsRepository } from '@wbfm/database';
import {
  findOpsCommand,
  OPS_COMMANDS,
  type OpsCommandMeta,
  type WbfmOpsResult,
} from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../services/base/deps';
import type { OpsConfirmOptions } from '../confirm';
import { createOpsRuntime } from '../execute';

/** v7.58：MCP 薄适配层（同一命令注册表/同一运行时/同一确认与审计，不复制第二套实现） */

export interface OpsMcpToolDescriptor {
  name: string;
  description: string;
  inputSchema: OpsCommandMeta['paramsSchema'];
  annotations: { readOnlyHint: boolean; destructiveHint: boolean };
}

export function opsMcpToolName(commandId: string): string {
  return `wbfm.${commandId.replace(/\./g, '_')}`;
}

const GENERIC_TOOLS: OpsMcpToolDescriptor[] = [
  {
    name: 'wbfm_preview',
    description: '预览写命令并返回一次性 confirmToken（与内置 wbfm_preview 等价）',
    inputSchema: {
      type: 'object',
      properties: {
        commandId: { type: 'string', description: '写命令 id' },
        args: { type: 'object', description: '命令参数对象' },
        idempotencyKey: { type: 'string', description: '幂等键' },
      },
      required: ['commandId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'wbfm_execute',
    description: '携带用户确认后的 confirmToken 执行写命令（与内置 wbfm_execute 等价）',
    inputSchema: {
      type: 'object',
      properties: {
        commandId: { type: 'string', description: '写命令 id' },
        args: { type: 'object', description: '与预览一致的参数对象' },
        confirmToken: { type: 'string', description: '用户确认后的一次性令牌' },
        idempotencyKey: { type: 'string', description: '幂等键' },
      },
      required: ['commandId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
];

/** 由命令注册表生成 MCP 工具描述（每命令一个工具 + 2 个通用写协议工具） */
export function buildOpsMcpManifest(): { tools: OpsMcpToolDescriptor[] } {
  const commandTools = OPS_COMMANDS.map((command) => ({
    name: opsMcpToolName(command.id),
    description: `${command.title}：${command.summary}`,
    inputSchema: command.paramsSchema,
    annotations: { readOnlyHint: command.risk === 'read', destructiveHint: command.risk === 'destructive' },
  }));
  return { tools: [...commandTools, ...GENERIC_TOOLS] };
}

export function readAllowedOpsMcpClients(db: ServiceDeps['db']): string[] {
  const raw = createSettingsRepository(db).getJson<unknown>('ops-mcp', {});
  const list =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as { allowedClients?: unknown }).allowedClients
      : [];
  return Array.isArray(list)
    ? list.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
    : [];
}

export function isOpsMcpClientAllowed(db: ServiceDeps['db'], clientId: string): boolean {
  const id = clientId.trim();
  return id.length > 0 && readAllowedOpsMcpClients(db).includes(id);
}

export interface OpsMcpInvokeInput {
  clientId: string;
  toolName: string;
  args?: Record<string, unknown>;
  confirmToken?: string;
  idempotencyKey?: string;
}

const commandIdsByTool = new Map(OPS_COMMANDS.map((command) => [opsMcpToolName(command.id), command.id]));

/** 受信 MCP 客户端调用入口：授权校验 → 同一运行时执行（read→execute，write→executeWrite，审计 source=mcp:<clientId>） */
export async function invokeOpsMcpTool(
  deps: ServiceDeps,
  input: OpsMcpInvokeInput,
  confirmOptions: OpsConfirmOptions = {},
): Promise<WbfmOpsResult> {
  const clientId = input.clientId?.trim() ?? '';
  if (!clientId || !isOpsMcpClientAllowed(deps.db, clientId)) {
    return {
      ok: false,
      commandId: input.toolName,
      reason: 'unauthorized_client',
      nextActions: ['联系管理员将该客户端加入 Ops MCP 授权列表（ops-mcp.allowedClients）'],
    };
  }
  const runtime = createOpsRuntime(deps, confirmOptions);
  const context = { source: `mcp:${clientId}`, conversationId: `mcp:${clientId}` };
  if (input.toolName === 'wbfm_preview') {
    const args = input.args ?? {};
    return runtime.preview(
      {
        commandId: typeof args.commandId === 'string' ? args.commandId : '',
        ...(args.args && typeof args.args === 'object' && !Array.isArray(args.args)
          ? { args: args.args as Record<string, unknown> }
          : {}),
        ...(typeof args.idempotencyKey === 'string' ? { idempotencyKey: args.idempotencyKey } : {}),
      },
      context,
    );
  }
  if (input.toolName === 'wbfm_execute') {
    const args = input.args ?? {};
    return runtime.executeWrite(
      {
        commandId: typeof args.commandId === 'string' ? args.commandId : '',
        ...(args.args && typeof args.args === 'object' && !Array.isArray(args.args)
          ? { args: args.args as Record<string, unknown> }
          : {}),
        ...(typeof args.confirmToken === 'string'
          ? { confirmToken: args.confirmToken }
          : input.confirmToken
            ? { confirmToken: input.confirmToken }
            : {}),
        ...(typeof args.idempotencyKey === 'string'
          ? { idempotencyKey: args.idempotencyKey }
          : input.idempotencyKey
            ? { idempotencyKey: input.idempotencyKey }
            : {}),
      },
      context,
    );
  }
  const commandId = commandIdsByTool.get(input.toolName);
  const command = commandId ? findOpsCommand(commandId) : null;
  if (!command) {
    return runtime.execute(input.toolName, input.args ?? {}, context);
  }
  if (command.risk === 'read') return runtime.execute(command.id, input.args ?? {}, context);
  return runtime.executeWrite(
    {
      commandId: command.id,
      args: input.args ?? {},
      ...(input.confirmToken ? { confirmToken: input.confirmToken } : {}),
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    },
    context,
  );
}
