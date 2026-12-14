import { actionAssetDescriptorSchema } from '@wbfm/shared/schemas';
import { draftFromRecord, type DraftDefaults } from './normalize';
import type { MotionDraft } from './types';

const DESCRIPTOR_REQUIRED_KEYS = [
  'sourceKind', 'usage', 'distribution', 'license', 'rigCompatibility', 'access', 'reviewStatus',
] as const;

function descriptorView(draft: MotionDraft, createdAt?: unknown): Record<string, unknown> {
  return {
    id: draft.id,
    legacyIds: draft.legacyIds,
    sourceKind: draft.sourceKind,
    usage: draft.usage,
    distribution: draft.distribution,
    license: draft.license,
    ...(draft.checksum ? { checksum: draft.checksum } : {}),
    ...(draft.byteLength ? { byteLength: draft.byteLength } : {}),
    ...(draft.durationMs !== undefined ? { durationMs: draft.durationMs } : {}),
    rigCompatibility: draft.rigCompatibility,
    loopQuality: draft.loopQuality,
    access: draft.access,
    reviewStatus: draft.reviewStatus,
    ...(draft.sourceUrl ? { sourceUrl: draft.sourceUrl } : {}),
    ...(draft.author ? { author: draft.author } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
  };
}

function markSchemaFailure(draft: MotionDraft, error: { issues: readonly { path: PropertyKey[]; message: string }[] }) {
  draft.metadataValid = false;
  for (const issue of error.issues.slice(0, 8)) {
    draft.issues.push(`schema:${issue.path.join('.') || 'root'}:${issue.message}`);
  }
}

/**
 * 完整 additive 行可复用共享 zod 门；旧行缺少新列不是“坏数据”，
 * 保持 valid=true，但因 usage/access/review/rig 保守默认而不可播放。
 */
export function draftFromAssetInput(
  input: unknown,
  defaults: DraftDefaults,
  mode: 'legacy-row' | 'descriptor' | 'explicit',
): { draft?: MotionDraft; invalidId: boolean } {
  const result = draftFromRecord(input, defaults);
  if (!result.draft) return result;
  const draft = result.draft;
  const record = input as Record<string, unknown>;
  if (mode === 'descriptor') {
    const missing = DESCRIPTOR_REQUIRED_KEYS.filter((key) => record[key] === undefined || record[key] === null);
    if (missing.length > 0) {
      draft.metadataValid = false;
      for (const key of missing) draft.issues.push(`missing-${key}`);
      return result;
    }
  }
  const complete = mode === 'descriptor' ||
    DESCRIPTOR_REQUIRED_KEYS.every((key) => record[key] !== undefined && record[key] !== null);
  if (!complete) return result;

  // 完整描述符必须满足 shared 的严格形状；canonicalId 只是旧行投影辅助字段，
  // 不能替代 id，也不能借“完整形状”路径绕过 unknown keys/createdAt 校验。
  if (complete && record.id === undefined) {
    markSchemaFailure(draft, { issues: [{ path: ['id'], message: 'required' }] });
    return result;
  }

  if (draft.distribution === 'builtin' && draft.license.redistribution !== 'yes') {
    draft.issues.push('builtin-redistribution-required');
  }
  const parsed = actionAssetDescriptorSchema.safeParse(
    mode === 'descriptor' ? record : descriptorView(draft, record.createdAt),
  );
  if (parsed.success) {
    draft.descriptor = parsed.data;
  } else if (mode === 'descriptor') {
    markSchemaFailure(draft, parsed.error);
  } else {
    // 旧 API 行只带部分 additive 字段时仍可展示；只有“完整描述形状”的违规才判无效。
    markSchemaFailure(draft, parsed.error);
  }
  return result;
}

/** 合并互补元数据后重新生成快照，避免打包门使用合并前的旧 checksum/许可。 */
export function refreshDescriptor(draft: MotionDraft): void {
  if (!DESCRIPTOR_REQUIRED_KEYS.every((key) => draft.provided.has(key))) return;
  const parsed = actionAssetDescriptorSchema.safeParse(descriptorView(draft));
  if (parsed.success) {
    draft.descriptor = parsed.data;
  } else {
    draft.descriptor = undefined;
    markSchemaFailure(draft, parsed.error);
    draft.metadataValid = false;
  }
}
