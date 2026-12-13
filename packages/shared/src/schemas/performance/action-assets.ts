/**
 * v7.71 U1-1：统一动作资产描述。
 * 元数据“可播放/可打包”分离：许可、来源、指纹、rig 兼容与动态评审缺一不可；
 * 本模块只做显式规则，不替代法务终审、资产加载器或真机主观验收。
 */
import { z } from 'zod';

export const ACTION_SOURCE_KINDS = ['procedural', 'vrma', 'behavior', 'pose', 'embedded'] as const;
export const ACTION_USAGES = ['idle', 'gesture', 'reaction', 'story', 'locomotion', 'interaction'] as const;
export const ACTION_DISTRIBUTIONS = ['builtin', 'user-import', 'local-trial', 'capability-pack'] as const;
export const ACTION_ACCESS = ['preview', 'story', 'idlePool'] as const;
export const REVIEW_STATUSES = [
  'candidate', 'acquired', 'converted', 'load-passed', 'dynamic-passed', 'approved', 'rejected',
] as const;
export const CAPABILITY_VALUES = ['unknown', 'load-passed', 'dynamic-passed', 'incompatible'] as const;
export const LOOP_QUALITIES = ['not-applicable', 'unknown', 'seamless', 'needs-transition', 'rejected'] as const;
export const LICENSE_VALUES = ['yes', 'no', 'unknown'] as const;

const id = z.string().trim().min(1).max(120);
const evidence = z.string().trim().min(1).max(500);
const triState = z.enum(LICENSE_VALUES);
const rigCompatibilitySchema = z.object({
  vrm0: z.enum(CAPABILITY_VALUES).default('unknown'),
  vrm1: z.enum(CAPABILITY_VALUES).default('unknown'),
  live2d: z.enum(CAPABILITY_VALUES).default('unknown'),
}).strict();

export const actionAssetLicenseSchema = z.object({
  /** SPDX/许可名；unknown 只表示未核实，不表示允许使用。 */
  id: z.string().trim().min(1).max(120),
  commercial: triState.default('unknown'),
  modification: triState.default('unknown'),
  redistribution: triState.default('unknown'),
  evidenceRef: evidence.optional(),
}).strict();

export const actionAssetDescriptorSchema = z.object({
  id,
  legacyIds: z.array(id).max(32).optional(),
  sourceKind: z.enum(ACTION_SOURCE_KINDS),
  usage: z.enum(ACTION_USAGES),
  distribution: z.enum(ACTION_DISTRIBUTIONS),
  sourceUrl: z.string().trim().url().max(1000).optional(),
  author: z.string().trim().min(1).max(160).optional(),
  license: actionAssetLicenseSchema,
  checksum: z.string().regex(/^[a-f0-9]{64}$/i, 'sha256 必须是 64 位 hex').optional(),
  byteLength: z.number().int().positive().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  rigCompatibility: rigCompatibilitySchema,
  loopQuality: z.enum(LOOP_QUALITIES).default('unknown'),
  access: z.array(z.enum(ACTION_ACCESS)).min(1).max(3),
  reviewStatus: z.enum(REVIEW_STATUSES),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
}).strict().superRefine((asset, ctx) => {
  if (asset.distribution === 'builtin' && asset.license.redistribution !== 'yes') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['license', 'redistribution'],
      message: 'builtin 资产必须明确允许再分发；unknown/no 只能用于本地试播或用户导入',
    });
  }
});
export type ActionAssetDescriptor = z.infer<typeof actionAssetDescriptorSchema>;
export type ActionRig = keyof z.infer<typeof rigCompatibilitySchema>;

export interface ActionAssetUseContext {
  rig: ActionRig;
  usage: (typeof ACTION_USAGES)[number];
  access: (typeof ACTION_ACCESS)[number];
}

/** 使用门槛：拒绝/明确不兼容/用途或访问位不符均不可用；unknown 不猜测可播放。 */
export function canUseActionAsset(
  asset: ActionAssetDescriptor,
  context: ActionAssetUseContext,
): { ok: boolean; reason?: 'rejected' | 'review-incomplete' | 'rig-incompatible' | 'rig-unknown' | 'usage' | 'access' } {
  if (asset.reviewStatus === 'rejected') return { ok: false, reason: 'rejected' };
  if (['candidate', 'acquired', 'converted'].includes(asset.reviewStatus)) {
    return { ok: false, reason: 'review-incomplete' };
  }
  const rig = asset.rigCompatibility[context.rig];
  if (rig === 'incompatible') return { ok: false, reason: 'rig-incompatible' };
  if (rig === 'unknown') return { ok: false, reason: 'rig-unknown' };
  if (asset.usage !== context.usage) return { ok: false, reason: 'usage' };
  if (!asset.access.includes(context.access)) return { ok: false, reason: 'access' };
  return { ok: true };
}

/** 内置/内容包分发的最小证据门；不表示法务已批准所有使用场景。 */
export function canBundleActionAsset(asset: ActionAssetDescriptor): boolean {
  return asset.license.redistribution === 'yes' &&
    asset.reviewStatus === 'approved' &&
    Boolean(asset.checksum && asset.checksum.trim()) &&
    Boolean(asset.sourceUrl || asset.license.evidenceRef);
}
