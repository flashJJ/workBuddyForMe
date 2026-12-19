import { z } from 'zod';
import { spatialRectSchema } from './geometry';

const id = z.string().trim().min(1).max(160);
const generation = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const OBSERVATION_PROVIDERS = ['uia', 'browser-dom', 'shell', 'screenshot-vlm', 'user-pick'] as const;
export type ObservationProvider = (typeof OBSERVATION_PROVIDERS)[number];
export const TARGET_KINDS = ['file', 'folder', 'window', 'button', 'link', 'text', 'point'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];
export const TARGET_VERIFICATION_STATES = ['verified', 'unverified', 'needs_confirmation', 'unlocated', 'stale'] as const;
export type TargetVerificationState = (typeof TARGET_VERIFICATION_STATES)[number];

export const providerIdentitySchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('uia'),
    windowHandle: id,
    processId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    uiaPath: z.string().trim().min(1).max(512),
  }).strict(),
  z.object({
    provider: z.literal('browser-dom'),
    runId: id,
    frameId: id,
    elementRef: id,
    pageGeneration: generation,
  }).strict(),
  z.object({
    provider: z.literal('shell'),
    itemId: id,
    shellPathHash: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict(),
  z.object({
    provider: z.literal('screenshot-vlm'),
    captureId: id,
    imageGeneration: generation,
  }).strict(),
  z.object({
    provider: z.literal('user-pick'),
    pickId: id,
  }).strict(),
]);

export type ProviderIdentity = z.infer<typeof providerIdentitySchema>;

export const approachAnchorSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  space: z.literal('dipGlobal'),
  displayId: id,
  scaleFactor: z.number().finite().positive().max(8),
  geometryVersion: generation,
  observedAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
export type ApproachAnchor = z.infer<typeof approachAnchorSchema>;

export const spatialTargetSchema = z.object({
  targetId: id,
  observationGeneration: generation,
  providerIdentity: providerIdentitySchema,
  kind: z.enum(TARGET_KINDS),
  verificationState: z.enum(TARGET_VERIFICATION_STATES),
  actionable: z.boolean(),
  confidence: z.number().finite().min(0).max(1),
  targetRect: spatialRectSchema.nullable(),
  approachAnchor: approachAnchorSchema.nullable(),
  observedAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  expiresAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict().superRefine((value, ctx) => {
  if (value.expiresAt <= value.observedAt) {
    ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt must be after observedAt' });
  }
  if (value.actionable && (value.verificationState !== 'verified' || value.targetRect === null)) {
    ctx.addIssue({ code: 'custom', path: ['actionable'], message: 'actionable requires verified identity and rect' });
  }
  if (value.approachAnchor && value.targetRect) {
    const a = value.approachAnchor;
    const r = value.targetRect;
    if (a.displayId !== r.displayId || a.geometryVersion !== r.geometryVersion) {
      ctx.addIssue({ code: 'custom', path: ['approachAnchor'], message: 'display generation mismatch' });
    }
  }
});
export type SpatialTarget = z.infer<typeof spatialTargetSchema>;

/** 非加密摘要：只用于日志关联，不能当作授权凭证或防碰撞 ID。 */
export interface SpatialTargetSummary {
  digest: string;
  provider: ObservationProvider;
  kind: TargetKind;
  verificationState: TargetVerificationState;
  actionable: boolean;
  displayDigest: string | null;
  geometryVersion: number | null;
  rect: { x: number; y: number; width: number; height: number } | null;
  observedAt: number;
  expiresAt: number;
}

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function summarizeSpatialTarget(target: SpatialTarget): SpatialTargetSummary {
  const rect = target.targetRect;
  const summary: SpatialTargetSummary = {
    digest: '',
    provider: target.providerIdentity.provider,
    kind: target.kind,
    verificationState: target.verificationState,
    actionable: target.actionable,
    displayDigest: rect?.displayId ? `fnv1a32:${fnv1a32(rect.displayId)}` : null,
    geometryVersion: rect?.geometryVersion ?? null,
    rect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
    observedAt: target.observedAt,
    expiresAt: target.expiresAt,
  };
  summary.digest = `fnv1a32:${fnv1a32(JSON.stringify(summary))}`;
  return summary;
}
