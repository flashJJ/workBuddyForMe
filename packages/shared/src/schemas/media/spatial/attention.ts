import { z } from 'zod';
import { spatialPointSchema, spatialRectSchema } from './geometry';

const id = z.string().trim().min(1).max(160);
const generation = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const ATTENTION_SOURCES = [
  'user',
  'speech',
  'pointer',
  'task',
  'environment',
  'privacy',
  'sleep',
  'debug',
] as const;
export type AttentionSource = (typeof ATTENTION_SOURCES)[number];

/** 数值越大优先级越高；会议 speaker/focus/camera 不在本枚举内。 */
export const ATTENTION_PRIORITIES = {
  idle: 0,
  environment: 10,
  pointer: 20,
  task: 30,
  speech: 40,
  user: 50,
  debug: 60,
  sleep: 90,
  privacy: 100,
} as const;
export type AttentionPriority = keyof typeof ATTENTION_PRIORITIES;
export const attentionPrioritySchema = z.enum(['idle', 'environment', 'pointer', 'task', 'speech', 'user', 'debug', 'sleep', 'privacy']);

export const ATTENTION_CAPABILITIES = ['full-body', 'head-only', 'eye-only', 'degraded'] as const;
export type AttentionCapability = (typeof ATTENTION_CAPABILITIES)[number];

const attentionBase = {
  attentionId: id,
  generation,
  observedAt: timestamp,
  expiresAt: timestamp.nullable(),
};

/** 方向使用当前宠物参考系弧度；屏幕点必须带显示几何代际。 */
export const attentionTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    ...attentionBase,
    kind: z.literal('yaw'),
    source: z.enum(ATTENTION_SOURCES),
    yaw: z.number().finite().min(-Math.PI * 2).max(Math.PI * 2),
  }).strict(),
  z.object({
    ...attentionBase,
    kind: z.literal('screen-point'),
    source: z.enum(ATTENTION_SOURCES),
    point: spatialPointSchema,
  }).strict(),
  z.object({
    ...attentionBase,
    kind: z.literal('screen-rect'),
    source: z.enum(ATTENTION_SOURCES),
    rect: spatialRectSchema,
  }).strict(),
]).superRefine((value, ctx) => {
  if (value.expiresAt === null && value.source !== 'privacy' && value.source !== 'sleep') {
    ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'only persistent privacy/sleep state may omit TTL' });
  }
  if (value.expiresAt !== null && value.expiresAt <= value.observedAt) {
    ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt must be after observedAt' });
  }
});
export type AttentionTarget = z.infer<typeof attentionTargetSchema>;

export const attentionDecisionSchema = z.object({
  attentionId: id.nullable(),
  generation,
  expiresAt: timestamp.nullable(),
  bodyYawTarget: z.number().finite(),
  /** 头部分量（≤26°）；脊柱另见 spineYaw（≤8°）。 */
  remainingHeadYaw: z.number().finite(),
  spineYaw: z.number().finite(),
  remainingHeadPitch: z.number().finite(),
  gazeWeight: z.number().finite().min(0).max(1),
  capability: z.enum(ATTENTION_CAPABILITIES),
  explicitFaceAway: z.boolean(),
  movementYaw: z.number().finite(),
}).strict();
export type AttentionDecision = z.infer<typeof attentionDecisionSchema>;

export const ORIENTATION_REFERENCE_FRAMES = ['vrm-local', 'stage-world', 'screen-camera'] as const;
export type OrientationReferenceFrame = (typeof ORIENTATION_REFERENCE_FRAMES)[number];

/**
 * Task 1A 只冻结只读形状；构造函数与帧顺序由 Task 1B 实现。
 * 所有角均为 rad，frameId 在单次 model session 内单调递增。
 */
export const propYawByTopologySchema = z.object({
  /** 现有渲染 scene 下的唯一场景道具根。 */
  sceneFixed: z.number().finite(),
  /** 当前不存在；未来新增身体跟随节点时才填实际值。 */
  bodyFollowing: z.number().finite().nullable(),
  /** 手持道具由手骨世界变换驱动，不能再叠加 root yaw。 */
  hand: z.literal('bone-world'),
}).strict();
export type PropYawByTopology = z.infer<typeof propYawByTopologySchema>;

export const orientationFrameSchema = z.object({
  frameId: generation,
  referenceFrame: z.enum(ORIENTATION_REFERENCE_FRAMES),
  baseSceneRotationY: z.number().finite(),
  turnYaw: z.number().finite(),
  sceneFacingCurrent: z.number().finite(),
  sceneFacingLock: z.number().finite().min(0).max(1),
  swayYaw: z.number().finite(),
  rootYaw: z.number().finite(),
  delta: z.number().finite(),
  effectiveBodyYaw: z.number().finite(),
  parentWorldYaw: z.number().finite().nullable(),
  attentionYaw: z.number().finite().nullable(),
  movementYaw: z.number().finite(),
  propYaw: propYawByTopologySchema,
}).strict();
export type OrientationFrame = Readonly<z.infer<typeof orientationFrameSchema> & {
  propYaw: Readonly<z.infer<typeof propYawByTopologySchema>>;
}>;
