/**
 * v5.7 Pet MCP 契约：7 个工具的参数与桌面控制通道 `/pet/*` 载荷。
 *
 * 只放行开关桌宠、说话、播动作、舒适参数与换模型；presence/隐私/键入开关不在
 * 协议内（`.strict()` 会把未知字段判为非法）。
 */
import { z } from 'zod';
import { PET_QUICK_ACTIONS } from './pet/commands';

export const PET_MCP_TOOL_NAMES = [
  'pet_status',
  'pet_open',
  'pet_close',
  'pet_say',
  'pet_play_action',
  'pet_set_comfort',
  'pet_switch_model',
] as const;
export type PetMcpToolName = (typeof PET_MCP_TOOL_NAMES)[number];

export const PET_SAY_MAX_LENGTH = 120;
export const PET_SAY_MIN_DURATION_MS = 1_000;
export const PET_SAY_MAX_DURATION_MS = 15_000;

export const petStatusResponseSchema = z.object({
  open: z.boolean(),
  modelId: z.string(),
  presenceEnabled: z.boolean(),
  presencePaused: z.boolean(),
});
export type PetStatusResponse = z.infer<typeof petStatusResponseSchema>;

const modelIdSchema = z.string().min(1).max(64);

const openCommand = z.object({ action: z.literal('open'), modelId: modelIdSchema.optional() }).strict();
const closeCommand = z.object({ action: z.literal('close') }).strict();
const sayCommand = z
  .object({
    action: z.literal('say'),
    text: z.string().min(1).max(PET_SAY_MAX_LENGTH),
    durationMs: z.number().int().min(PET_SAY_MIN_DURATION_MS).max(PET_SAY_MAX_DURATION_MS).optional(),
  })
  .strict();
const playCommand = z
  .object({
    action: z.literal('play'),
    quickAction: z.enum(PET_QUICK_ACTIONS),
  })
  .strict();
const comfortCommand = z
  .object({
    action: z.literal('comfort'),
    scale: z.number().min(0.6).max(1.5).optional(),
    opacity: z.number().min(0.2).max(1).optional(),
    quiet: z.boolean().optional(),
  })
  .strict();
const modelCommand = z.object({ action: z.literal('model'), modelId: modelIdSchema }).strict();

export const petCommandRequestSchema = z
  .union([openCommand, closeCommand, sayCommand, playCommand, comfortCommand, modelCommand])
  .refine(
    (value) =>
      value.action !== 'comfort' ||
      value.scale !== undefined ||
      value.opacity !== undefined ||
      value.quiet !== undefined,
    { message: 'comfort 至少提供一个字段' },
  );
export type PetCommandRequest = z.infer<typeof petCommandRequestSchema>;

export const petCommandResponseSchema = z.object({
  ok: z.literal(true),
  open: z.boolean(),
  modelId: z.string(),
});
export type PetCommandResponse = z.infer<typeof petCommandResponseSchema>;

/** MCP tools/list 的 inputSchema（JSON Schema，保持与 zod 校验一致） */
export const PET_MCP_INPUT_SCHEMAS: Record<PetMcpToolName, Record<string, unknown>> = {
  pet_status: { type: 'object', properties: {}, additionalProperties: false },
  pet_open: {
    type: 'object',
    properties: { modelId: { type: 'string', minLength: 1, maxLength: 64 } },
    additionalProperties: false,
  },
  pet_close: { type: 'object', properties: {}, additionalProperties: false },
  pet_say: {
    type: 'object',
    properties: {
      text: { type: 'string', minLength: 1, maxLength: PET_SAY_MAX_LENGTH },
      durationMs: {
        type: 'integer',
        minimum: PET_SAY_MIN_DURATION_MS,
        maximum: PET_SAY_MAX_DURATION_MS,
      },
    },
    required: ['text'],
    additionalProperties: false,
  },
  pet_play_action: {
    type: 'object',
    properties: { quickAction: { type: 'string', enum: [...PET_QUICK_ACTIONS] } },
    required: ['quickAction'],
    additionalProperties: false,
  },
  pet_set_comfort: {
    type: 'object',
    properties: {
      scale: { type: 'number', minimum: 0.6, maximum: 1.5 },
      opacity: { type: 'number', minimum: 0.2, maximum: 1 },
      quiet: { type: 'boolean' },
    },
    additionalProperties: false,
  },
  pet_switch_model: {
    type: 'object',
    properties: { modelId: { type: 'string', minLength: 1, maxLength: 64 } },
    required: ['modelId'],
    additionalProperties: false,
  },
};

export const PET_MCP_TOOL_DESCRIPTIONS: Record<PetMcpToolName, string> = {
  pet_status: '读取桌宠开关、当前模型与陪伴信号状态',
  pet_open: '打开桌宠，可指定模型 id',
  pet_close: '关闭桌宠',
  pet_say: '让桌宠显示一句气泡台词（不触发语音朗读）',
  pet_play_action: '播放白名单内的桌宠快捷动作',
  pet_set_comfort: '调整桌宠缩放、不透明度与安静模式（不能修改陪伴/隐私开关）',
  pet_switch_model: '原位切换桌宠模型',
};
