import type {
  ACTION_ACCESS,
  ACTION_DISTRIBUTIONS,
  ACTION_SOURCE_KINDS,
  ACTION_USAGES,
  ActionAssetDescriptor,
  ActionAssetUseFailure,
  ActionRig,
  CAPABILITY_VALUES,
  LICENSE_VALUES,
  LOOP_QUALITIES,
  REVIEW_STATUSES,
} from '@wbfm/shared/schemas';

export type UnifiedSourceKind = (typeof ACTION_SOURCE_KINDS)[number] | 'unknown';
export type UnifiedUsage = (typeof ACTION_USAGES)[number] | 'unknown';
export type UnifiedDistribution = (typeof ACTION_DISTRIBUTIONS)[number] | 'unknown';
export type UnifiedAccess = (typeof ACTION_ACCESS)[number];
export type UnifiedReviewStatus = (typeof REVIEW_STATUSES)[number];
export type UnifiedRig = ActionRig;
export type UnifiedRigStatus = (typeof CAPABILITY_VALUES)[number];
export type UnifiedLoopQuality = (typeof LOOP_QUALITIES)[number];
export type UnifiedLicenseValue = (typeof LICENSE_VALUES)[number];
export type UnifiedLicense = ActionAssetDescriptor['license'];
export type UnifiedProvenance = 'procedural' | 'legacy-record' | 'explicit' | 'action-descriptor';

export type UnifiedPlayabilityFailure =
  | ActionAssetUseFailure
  | 'metadata-invalid'
  | 'metadata-conflict'
  | 'license-unknown'
  | 'license-denied';

export type UnifiedPlayabilityReason = UnifiedPlayabilityFailure | 'allowed';

export interface UnifiedAccessState {
  ok: boolean;
  reason: UnifiedPlayabilityReason;
}

export interface UnifiedBundleState {
  ok: boolean;
  reason: 'allowed' | 'distribution' | 'review-required' | 'license-unknown' | 'license-denied'
    | 'checksum-missing' | 'source-missing' | 'metadata-invalid';
}

/** 目录元数据；不包含 clip、GLB、URL 读取状态或加载句柄。 */
export interface UnifiedMotionMetadata {
  /** 目录行键；同 id 但指纹冲突的不同文件会有不同 catalogKey。 */
  catalogKey: string;
  id: string;
  /** 旧剧本 ID / 旧 motion:<fileRef> / 调用方提供的别名，不含当前 id。 */
  legacyIds: string[];
  /** 合并前各来源行 ID，仅供审计；不作为动作引用别名。 */
  sourceIds: string[];
  sourceKind: UnifiedSourceKind;
  usage: UnifiedUsage;
  distribution: UnifiedDistribution;
  access: UnifiedAccess[];
  reviewStatus: UnifiedReviewStatus;
  rigCompatibility: Record<UnifiedRig, UnifiedRigStatus>;
  license: UnifiedLicense;
  loopQuality: UnifiedLoopQuality;
  provenance: UnifiedProvenance;
  metadataValid: boolean;
  issues: string[];
  name?: string;
  fileRef?: string;
  checksum?: string;
  byteLength?: number;
  durationMs?: number;
  sourceUrl?: string;
  author?: string;
}

export interface UnifiedMotionCatalogEntry extends UnifiedMotionMetadata {
  /** 按 projectUnifiedMotionCatalog({ rig }) 选择的当前模型结论。 */
  playability: Record<UnifiedAccess, UnifiedAccessState>;
  bundle: UnifiedBundleState;
}

/** 投影中间态；descriptor 只在内存中复用共享准入门，不触发加载。 */
export interface MotionDraft extends UnifiedMotionMetadata {
  descriptor?: ActionAssetDescriptor;
  /** 原始输入明确提供的字段；旧记录缺省值不参与跨来源冲突判定。 */
  provided: ReadonlySet<string>;
}

export type CatalogCountMap<T extends string> = Record<T, number>;

export interface UnifiedMotionCatalogStats {
  total: number;
  duplicateCount: number;
  bySourceKind: CatalogCountMap<UnifiedSourceKind>;
  byDistribution: CatalogCountMap<UnifiedDistribution>;
  byReviewStatus: CatalogCountMap<UnifiedReviewStatus>;
  playableByAccess: CatalogCountMap<UnifiedAccess>;
}

export interface UnifiedCatalogDiagnostic {
  index: number;
  source: 'motionAssets' | 'descriptors' | 'entries';
  code: 'invalid-record' | 'invalid-id';
}

export interface UnifiedMotionCatalog {
  /** 去重后的条目；统计只按该数组计数，不代表新增 VRMA 取得数。 */
  entries: UnifiedMotionCatalogEntry[];
  stats: UnifiedMotionCatalogStats;
  duplicateCount: number;
  diagnostics: UnifiedCatalogDiagnostic[];
  /** null 表示调用方未提供当前 rig，所有播放结论均为 rig-unknown。 */
  rig: UnifiedRig | null;
}

export interface ProjectUnifiedMotionCatalogInput {
  /** 默认传入现有 MOTIONS；显式 [] 可关闭程序化条目。 */
  motions?: readonly import('@wbfm/motion/contracts').MotionDefinition[];
  /** 旧 /api/motions 行或其 B2 additive 超集；未知字段逐字段回落。 */
  motionAssets?: readonly unknown[];
  /** 额外 ActionAssetDescriptor；运行时校验失败时保守保留并禁用播放。 */
  descriptors?: readonly unknown[];
  /** behavior / pose / embedded / procedural 等显式输入，不自动补 BEHAVIORS/POSES。 */
  entries?: readonly unknown[];
  /** 当前实际模型 rig；不要用目录存在代替该事实。 */
  rig?: UnifiedRig;
}
