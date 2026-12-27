/** v7.67 M1：观察运行态 UI 状态契约（模型/权限/暂停/进行中/脱敏审计）。 */
import { z } from 'zod';
import { OBSERVATION_AUDIT_RING_MAX } from './contracts';

export const OBSERVATION_MODEL_PROVIDERS = ['local', 'cloud', 'none'] as const;
export type ObservationModelProvider = (typeof OBSERVATION_MODEL_PROVIDERS)[number];
export const OBSERVATION_PERMISSION_STATES = ['granted', 'denied', 'unknown'] as const;
export type ObservationPermissionState = (typeof OBSERVATION_PERMISSION_STATES)[number];
export const OBSERVATION_AUDIT_RESULTS = ['success', 'empty', 'unavailable', 'invalid'] as const;

export const observationModelStatusSchema = z.object({
  provider: z.enum(OBSERVATION_MODEL_PROVIDERS),
  modelId: z.string().min(1).max(160).optional(),
  modelName: z.string().min(1).max(160).optional(),
  providerName: z.string().min(1).max(120).optional(),
}).strict();
export type ObservationModelStatus = z.infer<typeof observationModelStatusSchema>;

export const observationAuditViewSchema = z.object({
  at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  kind: z.string().regex(/^[a-z_]{1,40}$/),
  allowed: z.boolean(),
  reason: z.string().regex(/^[a-z0-9.:-]{1,40}$/),
  result: z.enum(OBSERVATION_AUDIT_RESULTS),
}).strict();
export type ObservationAuditView = z.infer<typeof observationAuditViewSchema>;

export const observationRuntimeStatusSchema = z.object({
  model: observationModelStatusSchema,
  permission: z.enum(OBSERVATION_PERMISSION_STATES),
  paused: z.boolean(),
  active: z.boolean(),
  audits: z.array(observationAuditViewSchema).max(OBSERVATION_AUDIT_RING_MAX),
}).strict();
export type ObservationRuntimeStatus = z.infer<typeof observationRuntimeStatusSchema>;

export const DEFAULT_OBSERVATION_RUNTIME_STATUS: ObservationRuntimeStatus = {
  model: { provider: 'none' },
  permission: 'unknown',
  paused: false,
  active: false,
  audits: [],
};
