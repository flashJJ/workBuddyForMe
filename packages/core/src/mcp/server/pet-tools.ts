/**
 * v5.7 Pet MCP 7 个工具：描述符 + 参数校验 + 调用桌面通道。
 *
 * 工具白名单固定；任何 presence/隐私/键入字段都会被 `.strict()` 判为非法。
 */
import { z } from 'zod';
import {
  PET_MCP_INPUT_SCHEMAS,
  PET_MCP_TOOL_DESCRIPTIONS,
  PET_MCP_TOOL_NAMES,
  type PetCommandRequest,
  type PetMcpToolName,
} from '@wbfm/shared/schemas';
import { PET_QUICK_ACTIONS } from '@wbfm/shared/pet';
import type { McpToolDescriptor } from './describe-tool';
import { McpInvalidParamsError, type McpCallResult } from './mcp-server-core';
import type { PetChannelClient } from '../../pet/channel-client';

export const PET_MCP_TOOLS: McpToolDescriptor[] = PET_MCP_TOOL_NAMES.map((name) => ({
  name,
  description: PET_MCP_TOOL_DESCRIPTIONS[name],
  inputSchema: PET_MCP_INPUT_SCHEMAS[name],
  // Pet MCP 不绑定工作流；该字段不会进入 MCP 报文
  workflowId: 'pet',
}));

const emptySchema = z.object({}).strict();
const modelIdSchema = z.string().min(1).max(64);
const openSchema = z.object({ modelId: modelIdSchema.optional() }).strict();
const saySchema = z
  .object({
    text: z.string().min(1).max(120),
    durationMs: z.number().int().min(1_000).max(15_000).optional(),
  })
  .strict();
const playSchema = z.object({ quickAction: z.enum(PET_QUICK_ACTIONS) }).strict();
const comfortSchema = z
  .object({
    scale: z.number().min(0.6).max(1.5).optional(),
    opacity: z.number().min(0.2).max(1).optional(),
    quiet: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.scale !== undefined || v.opacity !== undefined || v.quiet !== undefined, {
    message: '至少提供 scale/opacity/quiet 之一',
  });
const modelSchema = z.object({ modelId: modelIdSchema }).strict();

function text(value: unknown): McpCallResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

function parse<T>(schema: z.ZodType<T>, args: Record<string, unknown>): T {
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    throw new McpInvalidParamsError(parsed.error.issues);
  }
  return parsed.data;
}

export type PetToolHandler = (args: Record<string, unknown>) => Promise<McpCallResult>;

export function createPetToolHandlers(client: PetChannelClient): Map<PetMcpToolName, PetToolHandler> {
  const command = (request: PetCommandRequest) => async () => text(await client.command(request));

  return new Map<PetMcpToolName, PetToolHandler>([
    ['pet_status', async () => text(await client.status())],
    [
      'pet_open',
      async (args) => {
        const { modelId } = parse(openSchema, args);
        return command({ action: 'open', ...(modelId ? { modelId } : {}) })();
      },
    ],
    ['pet_close', async () => command({ action: 'close' })()],
    [
      'pet_say',
      async (args) => {
        const { text: line, durationMs } = parse(saySchema, args);
        return command({ action: 'say', text: line, ...(durationMs ? { durationMs } : {}) })();
      },
    ],
    [
      'pet_play_action',
      async (args) => {
        const { quickAction } = parse(playSchema, args);
        return command({ action: 'play', quickAction })();
      },
    ],
    [
      'pet_set_comfort',
      async (args) => {
        const patch = parse(comfortSchema, args);
        return command({ action: 'comfort', ...patch })();
      },
    ],
    [
      'pet_switch_model',
      async (args) => {
        const { modelId } = parse(modelSchema, args);
        return command({ action: 'model', modelId })();
      },
    ],
  ]);
}
