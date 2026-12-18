/**
 * v5.7 Pet MCP 契约：7 个工具的参数与桌面控制通道 `/pet/*` 载荷。
 *
 * 只放行开关桌宠、说话、播动作、舒适参数与换模型；presence/隐私/键入开关不在
 * 协议内（`.strict()` 会把未知字段判为非法）。
 */
import { z } from 'zod';
import { spatialTargetSchema } from './media/spatial/target';
import { APPROACH_MAX_CANDIDATES, petApproachCandidateSchema } from '../pet/approach/candidates';
import { PET_QUICK_ACTIONS } from './pet/commands';
import { petPublicPerformanceCommandSchema, petPerformanceReceiptSchema } from './pet/performance';
import {
  PET_PERFORM_TOOL_DESCRIPTIONS,
  PET_PERFORM_TOOL_INPUT_SCHEMAS,
} from './pet/performance/tool-schemas';

export const PET_MCP_TOOL_NAMES = [
  'pet_status',
  'pet_open',
  'pet_close',
  'pet_say',
  'pet_play_action',
  'pet_set_comfort',
  'pet_switch_model',
  // v6.3 M3：导戏工具
  'pet_capabilities',
  'pet_act',
  'pet_prop',
  'pet_stage',
  'pet_perform',
  // v7.7 Task 5：真实产品外部注意力目标入口
  'pet_attention',
  // v7.9 Task 5：目标接近（go 可达时经既有漫游移动，否则原地注视）
  'pet_approach',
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
  /** 当前桌宠实例实际上报的 rig；尚未加载/旧渲染层为 null。 */
  rig: z.enum(['vrm0', 'vrm1', 'live2d']).nullable().optional(),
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
const performCommand = z
  .object({
    action: z.literal('perform'),
    command: petPublicPerformanceCommandSchema,
  })
  .strict();
/** v7.7 Task 5：外部注意力目标产品输入（水平 yaw 或清除）。 */
export const PET_ATTENTION_MAX_YAW_RAD = Math.PI * 2;
export const PET_ATTENTION_TTL_DEFAULT_MS = 60_000;
export const PET_ATTENTION_TTL_MIN_MS = 100;
export const PET_ATTENTION_TTL_MAX_MS = 3_600_000;
export const petAttentionInputSchema = z.union([
  z.object({
    action: z.literal('set'),
    yaw: z.number().finite().min(-PET_ATTENTION_MAX_YAW_RAD).max(PET_ATTENTION_MAX_YAW_RAD),
    ttlMs: z.number().int().min(PET_ATTENTION_TTL_MIN_MS).max(PET_ATTENTION_TTL_MAX_MS).optional(),
  }).strict(),
  z.object({ action: z.literal('clear') }).strict(),
]);
export type PetAttentionInput = z.infer<typeof petAttentionInputSchema>;

/** v7.9 Task 5：目标接近输入（set 提供目标观察；roamingAllowed 默认 false 走原地注视）。 */
export const petApproachInputSchema = z.union([
  z.object({
    action: z.literal('set'),
    target: spatialTargetSchema,
    roamingAllowed: z.boolean().optional(),
    candidates: z.array(petApproachCandidateSchema).max(APPROACH_MAX_CANDIDATES).optional(),
  }).strict(),
  z.object({ action: z.literal('clear') }).strict(),
]);
export type PetApproachInput = z.infer<typeof petApproachInputSchema>;

/** v6.3 M3b：停止当前表演（导演台试演的中断入口） */
const stopCommand = z.object({ action: z.literal('stop') }).strict();
/** v7.7 Task 5：MCP 产品调用方 → 主进程外部注意力通道。 */
const attentionCommand = z.object({
  action: z.literal('attention'),
  source: z.enum(['user', 'speech', 'pointer', 'task', 'environment']).optional(),
  target: petAttentionInputSchema,
}).strict();
/** v7.9 Task 5：MCP 产品调用方 → 主进程接近会话通道。 */
const approachCommand = z.object({
  action: z.literal('approach'),
  target: petApproachInputSchema,
}).strict();

export const petCommandRequestSchema = z
  .union([
    openCommand,
    closeCommand,
    sayCommand,
    playCommand,
    comfortCommand,
    modelCommand,
    performCommand,
    stopCommand,
    attentionCommand,
    approachCommand,
  ])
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
  /** v6.3 M3：perform 动作的表演回执 */
  receipt: petPerformanceReceiptSchema.optional(),
});
export type PetCommandResponse = z.infer<typeof petCommandResponseSchema>;

const approachTargetJsonSchema = {
  type: 'object',
  properties: {
    targetId: { type: 'string' },
    observationGeneration: { type: 'integer', minimum: 0 },
    providerIdentity: { type: 'object' },
    kind: { type: 'string', enum: ['file', 'folder', 'window', 'button', 'link', 'text', 'point'] },
    verificationState: { type: 'string', enum: ['verified', 'unverified', 'needs_confirmation', 'unlocated', 'stale'] },
    actionable: { type: 'boolean' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    targetRect: { oneOf: [{ type: 'object' }, { type: 'null' }] },
    approachAnchor: { oneOf: [{ type: 'object' }, { type: 'null' }] },
    observedAt: { type: 'integer', minimum: 0 },
    expiresAt: { type: 'integer', minimum: 1 },
  },
  required: ['targetId', 'observationGeneration', 'providerIdentity', 'kind', 'verificationState',
    'actionable', 'confidence', 'targetRect', 'approachAnchor', 'observedAt', 'expiresAt'],
  additionalProperties: false,
};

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
  pet_capabilities: PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_capabilities,
  pet_act: PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_act,
  pet_prop: PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_prop,
  pet_stage: PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_stage,
  pet_perform: PET_PERFORM_TOOL_INPUT_SCHEMAS.pet_perform,
  pet_attention: {
    // 与 zod union 对齐：set 必带 yaw；clear 不接受 yaw/ttlMs
    anyOf: [
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['set'] },
          yaw: { type: 'number', minimum: -PET_ATTENTION_MAX_YAW_RAD, maximum: PET_ATTENTION_MAX_YAW_RAD },
          ttlMs: { type: 'integer', minimum: PET_ATTENTION_TTL_MIN_MS, maximum: PET_ATTENTION_TTL_MAX_MS },
        },
        required: ['action', 'yaw'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { action: { type: 'string', enum: ['clear'] } },
        required: ['action'],
        additionalProperties: false,
      },
    ],
  },
  pet_approach: {
    // 与 zod union 对齐：set 必带完整只读 SpatialTarget；candidates 仅只读候选；clear 不接受额外字段
    anyOf: [
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['set'] },
          target: approachTargetJsonSchema,
          roamingAllowed: { type: 'boolean' },
          candidates: {
            type: 'array',
            maxItems: APPROACH_MAX_CANDIDATES,
            items: {
              type: 'object',
              properties: {
                candidateId: { type: 'string', minLength: 1, maxLength: 120 },
                labelSummary: { type: 'string', minLength: 1, maxLength: 80 },
                confidence: { type: 'number', minimum: 0, maximum: 1 },
                target: approachTargetJsonSchema,
              },
              required: ['candidateId', 'labelSummary', 'confidence', 'target'], additionalProperties: false,
            },
          },
        },
        required: ['action', 'target'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { action: { type: 'string', enum: ['clear'] } },
        required: ['action'],
        additionalProperties: false,
      },
    ],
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
  pet_capabilities: PET_PERFORM_TOOL_DESCRIPTIONS.pet_capabilities,
  pet_act: PET_PERFORM_TOOL_DESCRIPTIONS.pet_act,
  pet_prop: PET_PERFORM_TOOL_DESCRIPTIONS.pet_prop,
  pet_stage: PET_PERFORM_TOOL_DESCRIPTIONS.pet_stage,
  pet_perform: PET_PERFORM_TOOL_DESCRIPTIONS.pet_perform,
  pet_attention: '让桌宠注意力朝向指定水平角（yaw 弧度，可选 ttlMs）或清除外部注意力目标',
  pet_approach: '请求桌宠接近已观察目标（仅 verified/actionable 且 roamingAllowed=true 时走既有漫游移动；否则原地注视），或清除接近会话',
};
