import { findOpsCommand, OPS_COMMANDS, type WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../services/base/deps';
import type { OpsConfirmOptions } from '../confirm';
import { createOpsRuntime } from '../execute';
import { isOpsMcpClientAllowed } from './endpoint-config';
import { opsMcpToolName } from './manifest';

/** v7.58/v7.63：MCP 薄适配层（同一命令注册表/同一运行时/同一确认与审计，不复制第二套实现） */

export {
  buildOpsMcpManifest,
  opsMcpToolName,
  type OpsMcpToolDescriptor,
} from './manifest';
export {
  isOpsMcpClientAllowed,
  readAllowedOpsMcpClients,
  readOpsMcpEndpointConfig,
  type OpsMcpEndpointConfig,
} from './endpoint-config';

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
