/**
 * v7.9 Task 5 D1-A：模型面 pet_approach 输入契约。
 * 模型只能选择受信任只读观察签发的引用（targetRef），不能自报完整 SpatialTarget/坐标；
 * 完整目标由 core MCP 层从受信任 registry 解析后经内部 /pet/command 下发。
 */
import { z } from 'zod';
import { APPROACH_MAX_CANDIDATES } from '../../pet/approach/candidates';

export const PET_APPROACH_TARGET_REF_MAX = 128;

const approachTargetRefSchema = z.string().trim().min(1).max(PET_APPROACH_TARGET_REF_MAX);

export const petApproachToolInputSchema = z.union([
  z.object({
    action: z.literal('set'),
    targetRef: approachTargetRefSchema,
    roamingAllowed: z.boolean().optional(),
    candidates: z.array(z.object({ targetRef: approachTargetRefSchema }).strict())
      .max(APPROACH_MAX_CANDIDATES).optional(),
  }).strict(),
  z.object({ action: z.literal('clear') }).strict(),
]);
export type PetApproachToolInput = z.infer<typeof petApproachToolInputSchema>;

const targetRefJsonSchema = {
  type: 'string', minLength: 1, maxLength: PET_APPROACH_TARGET_REF_MAX,
};

/** MCP tools/list 的 JSON Schema；与 zod 契约一致，不暴露完整坐标字段。 */
export const PET_APPROACH_TOOL_JSON_SCHEMA: Record<string, unknown> = {
  anyOf: [
    {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['set'] },
        targetRef: targetRefJsonSchema,
        roamingAllowed: { type: 'boolean' },
        candidates: {
          type: 'array',
          maxItems: APPROACH_MAX_CANDIDATES,
          items: {
            type: 'object',
            properties: { targetRef: targetRefJsonSchema },
            required: ['targetRef'],
            additionalProperties: false,
          },
        },
      },
      required: ['action', 'targetRef'],
      additionalProperties: false,
    },
    {
      type: 'object',
      properties: { action: { type: 'string', enum: ['clear'] } },
      required: ['action'],
      additionalProperties: false,
    },
  ],
};
