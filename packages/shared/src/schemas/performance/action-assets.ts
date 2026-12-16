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
export const ACTION_RIGS = ['vrm0', 'vrm1', 'live2d'] as const;
export const REVIEW_STATUSES = [
  'candidate', 'acquired', 'converted', 'load-passed', 'dynamic-passed', 'approved', 'rejected',
] as const;
export const CAPABILITY_VALUES = ['unknown', 'load-passed', 'dynamic-passed', 'incompatible'] as const;
export const LOOP_QUALITIES = ['not-applicable', 'unknown', 'seamless', 'needs-transition', 'rejected'] as const;
export const LICENSE_VALUES = ['yes', 'no', 'unknown'] as const;
/** legacyIds 最多保留的旧引用数量。 */
export const ACTION_ASSET_MAX_LEGACY_IDS = 32;

// media/motion-asset 的 fileRef 最长 120，旧引用 `motion:<fileRef>` 最长 127。
const id = z.string().trim().min(1).max(127);
const evidence = z.string().trim().min(1).max(500);
const triState = z.enum(LICENSE_VALUES);
export const actionAssetRigCompatibilitySchema = z.object({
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
  legacyIds: z.array(id).max(ACTION_ASSET_MAX_LEGACY_IDS).optional(),
  sourceKind: z.enum(ACTION_SOURCE_KINDS),
  usage: z.enum(ACTION_USAGES),
  distribution: z.enum(ACTION_DISTRIBUTIONS),
  sourceUrl: z.string().trim().url().max(1000).optional(),
  author: z.string().trim().min(1).max(160).optional(),
  license: actionAssetLicenseSchema,
  checksum: z.string().regex(/^[a-f0-9]{64}$/i, 'sha256 必须是 64 位 hex').optional(),
  byteLength: z.number().int().positive().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  rigCompatibility: actionAssetRigCompatibilitySchema,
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
export type ActionRig = keyof z.infer<typeof actionAssetRigCompatibilitySchema>;

export interface ActionAssetUseContext {
  rig: ActionRig;
  usage: (typeof ACTION_USAGES)[number];
  access: (typeof ACTION_ACCESS)[number];
}

export type ActionAssetUseFailure =
  | 'rejected' | 'review-incomplete' | 'review-required' | 'loop-quality'
  | 'rig-incompatible' | 'rig-unknown' | 'usage' | 'access';

/**
 * 用途分级门：preview 可 load-passed；story 需 dynamic-passed；
 * idlePool 需 approved 且循环已评审（seamless/needs-transition）。
 * unknown rig 不猜测可播放；access 位与 usage 始终单独检查。
 */
export function canUseActionAsset(
  asset: ActionAssetDescriptor,
  context: ActionAssetUseContext,
): { ok: boolean; reason?: ActionAssetUseFailure } {
  if (!ACTION_RIGS.includes(context.rig) || !asset.rigCompatibility ||
      !Object.prototype.hasOwnProperty.call(asset.rigCompatibility, context.rig)) {
    return { ok: false, reason: 'rig-unknown' };
  }
  if (asset.reviewStatus === 'rejected') return { ok: false, reason: 'rejected' };
  if (!REVIEW_STATUSES.includes(asset.reviewStatus) ||
      ['candidate', 'acquired', 'converted'].includes(asset.reviewStatus)) {
    return { ok: false, reason: 'review-incomplete' };
  }
  const rig = asset.rigCompatibility[context.rig];
  if (rig === 'incompatible') return { ok: false, reason: 'rig-incompatible' };
  // 绕过 zod 的调用也不能用自造的 'dynamic-passed' 字符串或 undefined 放行。
  if (rig !== 'load-passed' && rig !== 'dynamic-passed') return { ok: false, reason: 'rig-unknown' };
  // idlePool 是 idle 资产的专用入口；调用方不能用 gesture/story 查询绕过用途约束。
  if (!ACTION_USAGES.includes(context.usage) ||
      (context.access === 'idlePool' && context.usage !== 'idle')) {
    return { ok: false, reason: 'usage' };
  }
  if (asset.usage !== context.usage) return { ok: false, reason: 'usage' };
  if (!ACTION_ACCESS.includes(context.access) || !Array.isArray(asset.access) ||
      !asset.access.includes(context.access)) {
    return { ok: false, reason: 'access' };
  }
  if ((context.access === 'story' || context.access === 'idlePool') && rig !== 'dynamic-passed') {
    return { ok: false, reason: 'review-required' };
  }
  if (context.access === 'idlePool') {
    if (asset.reviewStatus !== 'approved') return { ok: false, reason: 'review-required' };
    if (!['seamless', 'needs-transition'].includes(asset.loopQuality)) {
      return { ok: false, reason: 'loop-quality' };
    }
  }
  return { ok: true };
}

/** 仅内置/内容包可打包；用户导入与本地试播不能借同一函数进入安装包。 */
export function canBundleActionAsset(asset: ActionAssetDescriptor): boolean {
  return ['builtin', 'capability-pack'].includes(asset.distribution) &&
    asset.license.redistribution === 'yes' &&
    asset.reviewStatus === 'approved' &&
    Boolean(asset.checksum && asset.checksum.trim()) &&
    Boolean(asset.sourceUrl || asset.license.evidenceRef);
}
