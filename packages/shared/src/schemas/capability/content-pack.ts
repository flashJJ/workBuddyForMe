/**
 * v7.71 U6-2：内容包统一资产引用契约（schema 层）。
 *
 * - 统一动作 ID：`vrma:` / `procedural:` / `behavior:` / `pose:`（兼容旧 `motion:` VRMA 引用）；
 * - 交互链：只允许安全的控制器/表现动作子集，不含字幕自由文本、脚本代码或桌面能力；
 * - 场景：复用 Scene 契约，id 强制 `pack.` 命名空间；
 * - 运行时缺失/降级评估与交互链编译见 `content-pack-report.ts`。
 */
import { z } from 'zod';
import { CONTENT_PACK_MAX_REQUIRES } from '../../constants';
import { RELATIONSHIP_LEVEL_NAMES } from '../chat/relationship-level';
import { EXPRESSION_TAGS } from '../emotion/expression';
import { isValidTriggerKey } from '../interaction/interaction-graph';
import { motionMoodSchema } from '../media/motion-asset';
import { PERFORMANCE_CHANNELS, type PerformanceChannel } from '../performance/intent';
import { sceneSchema } from '../script/scene';

export const CONTENT_PACK_ID_PREFIX = 'pack.';
export const CONTENT_PACK_ACTION_PREFIXES = ['procedural', 'vrma', 'behavior', 'pose'] as const;
export const CONTENT_PACK_LEGACY_ACTION_PREFIX = 'motion';
export const CONTENT_PACK_MAX_ACTIONS = 100;
export const CONTENT_PACK_MAX_INTERACTIONS = 20;
export const CONTENT_PACK_MAX_SCENES = 20;

/** 默认拒绝的越权桌面能力：内容包只能声明表现通道，不能申请观察/写入桌面。 */
export const CONTENT_PACK_FORBIDDEN_CHANNELS = ['desktop-observe', 'desktop-write'] as const;
export const CONTENT_PACK_CHANNELS = PERFORMANCE_CHANNELS.filter(
  (channel) => !(CONTENT_PACK_FORBIDDEN_CHANNELS as readonly string[]).includes(channel),
) as readonly Exclude<PerformanceChannel, 'desktop-observe' | 'desktop-write'>[];
export type ContentPackChannel = (typeof CONTENT_PACK_CHANNELS)[number];

export type ContentPackActionKind = (typeof CONTENT_PACK_ACTION_PREFIXES)[number];

export interface ParsedContentPackActionRef {
  kind: ContentPackActionKind;
  id: string;
  /** 规范形式的统一动作 ID；旧 `motion:` 保持原样作为 VRMA 兼容别名。 */
  canonical: string;
  legacy: boolean;
}

/**
 * 解析统一动作 ID；`procedural:motion.wave` / `pose:pose.bow` / `behavior:behavior.eat-rice`
 * / `vrma:<id>`；旧 `motion:<fileRef>` 只作为 VRMA 兼容别名。
 */
export function parseContentPackActionRef(raw: string): ParsedContentPackActionRef | null {
  const value = raw.trim();
  if (!value || value.length > 127 || /\s/.test(value)) return null;
  const sep = value.indexOf(':');
  if (sep <= 0) return null;
  const prefix = value.slice(0, sep);
  const id = value.slice(sep + 1).trim();
  if (!id || id.includes(':')) return null;
  if ((CONTENT_PACK_ACTION_PREFIXES as readonly string[]).includes(prefix)) {
    return { kind: prefix as ContentPackActionKind, id, canonical: value, legacy: false };
  }
  if (prefix === CONTENT_PACK_LEGACY_ACTION_PREFIX) {
    return { kind: 'vrma', id, canonical: value, legacy: true };
  }
  return null;
}

export const contentPackActionRefSchema = z
  .string()
  .trim()
  .min(3)
  .max(127)
  .superRefine((value, ctx) => {
    if (!parseContentPackActionRef(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          '动作 ID 必须形如 procedural:<id> / vrma:<id> / behavior:<id> / pose:<id> 或旧 motion:<fileRef>',
      });
    }
  });

const contentPackRequirementSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .superRefine((value, ctx) => {
    if ((CONTENT_PACK_FORBIDDEN_CHANNELS as readonly string[]).includes(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `内容包不允许声明桌面能力：${value}`,
      });
      return;
    }
    if (!(CONTENT_PACK_CHANNELS as readonly string[]).includes(value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `未知表现通道：${value}` });
    }
  })
  .transform((value) => value as ContentPackChannel);

const interactionKindSchema = z.enum(['head-touch', 'body-touch', 'raised', 'pinch']);
const squashNumber = z.number().min(0.5).max(2);

export const contentPackInteractionActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('interaction.start'), kind: interactionKindSchema }).strict(),
  z
    .object({ type: z.literal('interaction.end'), kind: interactionKindSchema.optional() })
    .strict(),
  z
    .object({
      type: z.literal('controller.playSquash'),
      scaleX: squashNumber.optional(),
      scaleY: squashNumber.optional(),
      durationMs: z.number().int().min(0).max(10_000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('controller.flashExpression'),
      tag: z.enum(EXPRESSION_TAGS),
      durationMs: z.number().int().min(0).max(60_000),
    })
    .strict(),
  z
    .object({
      type: z.literal('controller.setExpression'),
      tag: z.enum(EXPRESSION_TAGS),
      durationMs: z.number().int().min(0).max(60_000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('controller.tap'),
      intensity: z.number().min(0).max(2).optional(),
    })
    .strict(),
]);
export type ContentPackInteractionAction = z.infer<typeof contentPackInteractionActionSchema>;

const contentPackConditionSchema = z
  .object({
    minLevel: z.enum(RELATIONSHIP_LEVEL_NAMES).optional(),
    mood: motionMoodSchema.optional(),
    hours: z
      .object({
        startHour: z.number().int().min(0).max(23),
        endHour: z.number().int().min(0).max(23),
      })
      .strict()
      .optional(),
  })
  .strict();

export const contentPackInteractionSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(5)
      .max(80)
      .regex(/^pack\.[a-z0-9][a-z0-9._-]*$/, '交互链 id 必须形如 pack.<小写字母/数字>'),
    triggerKey: z.string().trim().refine(isValidTriggerKey, { message: '触发键不在允许范围内' }),
    condition: contentPackConditionSchema.optional(),
    priority: z.enum(['low', 'normal', 'high']),
    cooldownMs: z.number().int().min(0).max(60_000),
    actions: z.array(contentPackInteractionActionSchema).min(1).max(16),
  })
  .strict();
export type ContentPackInteraction = z.infer<typeof contentPackInteractionSchema>;

export const contentPackSceneSchema = sceneSchema.superRefine((scene, ctx) => {
  if (!scene.id.startsWith(CONTENT_PACK_ID_PREFIX)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['id'],
      message: `场景 id 必须以 ${CONTENT_PACK_ID_PREFIX} 开头`,
    });
  }
});
export type ContentPackScene = z.infer<typeof contentPackSceneSchema>;

export const contentPackPayloadSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(200).default(''),
    actions: z.array(contentPackActionRefSchema).max(CONTENT_PACK_MAX_ACTIONS).default([]),
    requires: z.array(contentPackRequirementSchema).max(CONTENT_PACK_MAX_REQUIRES).default([]),
    interactions: z.array(contentPackInteractionSchema).max(CONTENT_PACK_MAX_INTERACTIONS).default([]),
    scenes: z.array(contentPackSceneSchema).max(CONTENT_PACK_MAX_SCENES).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    const checkUnique = (items: readonly string[], label: string, path: string) => {
      const seen = new Set<string>();
      items.forEach((id, index) => {
        if (seen.has(id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [path, index],
            message: `${label} id 重复：${id}`,
          });
        }
        seen.add(id);
      });
    };
    checkUnique(value.actions, '动作', 'actions');
    checkUnique(value.interactions.map((item) => item.id), '交互链', 'interactions');
    checkUnique(value.scenes.map((item) => item.id), '场景', 'scenes');
    if (value.actions.length + value.interactions.length + value.scenes.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['actions'],
        message: '至少声明一个动作 ID、交互链或场景',
      });
    }
  });
export type ContentPackPayload = z.infer<typeof contentPackPayloadSchema>;
