import { OPS_COMMANDS, type OpsCommandMeta } from '@wbfm/shared/ops';

/** v7.63：Ops MCP 工具清单（从 adapter 拆出，避免命令模块仅需清单时引入运行时环） */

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
