import { z } from 'zod';

/**
 * v5.11 自我轨负载校验（与 export-self-track.ts 的形状一一对应）。
 * 只校验恢复必需字段，其余可选并带默认值，旧档/手工档可宽容降级。
 */

const idSchema = z.string().regex(/^\d+$/);

export const selfProfileSchema = z.object({
  selfKey: z.string().min(1),
  displayName: z.string().min(1),
  selfReference: z.string().nullable().optional(),
  origin: z.string().nullable().optional(),
  narrative: z.string().optional(),
  narrativeVersion: z.number().int().min(1).optional(),
  traits: z.array(z.string()).optional(),
  likes: z.array(z.string()).optional(),
  dislikes: z.array(z.string()).optional(),
  boundaries: z.array(z.string()).optional(),
  status: z.string().optional(),
  originStoryAt: z.string().nullable().optional(),
  lastReflectedAt: z.string().nullable().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const selfMemorySchema = z.object({
  id: idSchema,
  selfKey: z.string().min(1),
  kind: z.string().min(1),
  content: z.string().min(1),
  importance: z.number().min(0).max(1).optional(),
  confidence: z.number().min(0).max(1).optional(),
  status: z.string().optional(),
  source: z.string().min(1),
  sourceConversationId: z.string().nullable().optional(),
  sourceMessageId: z.string().nullable().optional(),
  subjectKey: z.string().nullable().optional(),
  occurredAt: z.string().nullable().optional(),
  recallCount: z.number().int().min(0).optional(),
  lastRecalledAt: z.string().nullable().optional(),
  reviewRequired: z.boolean().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const selfDesireSchema = z.object({
  id: idSchema,
  selfKey: z.string().min(1),
  kind: z.string().min(1),
  content: z.string().min(1),
  intensity: z.number().min(0).max(1).optional(),
  status: z.string().optional(),
  source: z.string().min(1),
  originMemoryId: z.string().nullable().optional(),
  cooldownUntil: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  lastActedAt: z.string().nullable().optional(),
  actCount: z.number().int().min(0).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const selfReflectionSchema = z.object({
  id: idSchema,
  selfKey: z.string().min(1),
  kind: z.string().min(1),
  summary: z.string(),
  narrativeBefore: z.string().nullable().optional(),
  narrativeAfter: z.string(),
  narrativeVersion: z.number().int().min(1).optional(),
  status: z.string().optional(),
  memoryCount: z.number().int().min(0).optional(),
  watermarkMemoryId: z.string().nullable().optional(),
  createdAt: z.string().min(1),
});

export const selfStrategySchema = z.object({
  id: idSchema,
  selfKey: z.string().min(1),
  domain: z.string().min(1),
  key: z.string().min(1),
  statement: z.string().min(1),
  confidence: z.number().min(0).max(1).optional(),
  trials: z.number().int().min(0).optional(),
  successes: z.number().int().min(0).optional(),
  status: z.string().optional(),
  lastUsedAt: z.string().nullable().optional(),
  lastOutcomeAt: z.string().nullable().optional(),
  locked: z.boolean().optional(),
  editedAt: z.string().nullable().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const selfDateSchema = z.object({
  id: idSchema,
  selfKey: z.string().min(1),
  kind: z.string().optional(),
  title: z.string().min(1),
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
  year: z.number().int().nullable().optional(),
  leadDays: z.number().int().min(0).optional(),
  enabled: z.boolean().optional(),
  lastAnnouncedOn: z.string().nullable().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
