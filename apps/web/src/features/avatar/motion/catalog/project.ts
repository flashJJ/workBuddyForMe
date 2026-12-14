import { MOTIONS } from '@wbfm/motion/motions';
import { draftFromAssetInput } from './descriptors';
import { dedupeDrafts, assignCatalogKeys } from './identity';
import { draftFromMotion } from './normalize';
import { evaluateBundle, evaluatePlayability, normalizeRig } from './playability';
import { summarizeCatalog, diagnostic } from './stats';
import type {
  MotionDraft,
  UnifiedCatalogDiagnostic,
  UnifiedMotionCatalog,
  UnifiedMotionCatalogEntry,
  UnifiedSourceKind,
} from './types';

/**
 * 纯内存投影：不 fetch、不读文件、不创建 loader、不解码 VRMA/GLB。
 * 默认 MOTIONS 只代表“注册表存在 + 旧 preview/story 引用范围”，
 * 不代表已完成当前 rig 动态评审、许可核实或可进入 idlePool。
 */
export function projectUnifiedMotionCatalog(
  input: import('./types').ProjectUnifiedMotionCatalogInput = {},
): UnifiedMotionCatalog {
  const drafts: MotionDraft[] = [];
  const diagnostics: UnifiedCatalogDiagnostic[] = [];
  const rig = normalizeRig(input.rig);

  for (const motion of input.motions ?? MOTIONS) {
    try {
      drafts.push(draftFromMotion(motion));
    } catch {
      diagnostics.push(diagnostic(drafts.length, 'entries', 'invalid-id'));
    }
  }

  const append = (
    values: readonly unknown[] | undefined,
    source: UnifiedCatalogDiagnostic['source'],
    defaults: Parameters<typeof draftFromAssetInput>[1],
    mode: 'legacy-row' | 'descriptor' | 'explicit',
  ) => {
    values?.forEach((value, index) => {
      const result = draftFromAssetInput(value, defaults, mode);
      if (result.draft) drafts.push(result.draft);
      else diagnostics.push(diagnostic(index, source, result.invalidId ? 'invalid-id' : 'invalid-record'));
    });
  };

  append(input.motionAssets, 'motionAssets', {
    sourceKind: 'vrma', usage: 'unknown', distribution: 'user-import',
    reviewStatus: 'acquired', provenance: 'legacy-record', access: [],
  }, 'legacy-row');
  append(input.descriptors, 'descriptors', {
    sourceKind: 'vrma', usage: 'unknown', distribution: 'local-trial',
    reviewStatus: 'candidate', provenance: 'action-descriptor',
  }, 'descriptor');
  append(input.entries, 'entries', {
    sourceKind: 'unknown', usage: 'unknown', distribution: 'unknown',
    reviewStatus: 'candidate', provenance: 'explicit',
  }, 'explicit');

  const deduped = dedupeDrafts(drafts);
  assignCatalogKeys(deduped.drafts);
  const entries: UnifiedMotionCatalogEntry[] = deduped.drafts.map((draft) => {
    const { descriptor, provided, ...metadata } = draft;
    void descriptor;
    void provided;
    return {
      ...metadata,
      legacyIds: [...draft.legacyIds],
      sourceIds: [...draft.sourceIds],
      access: [...draft.access],
      issues: [...draft.issues],
      rigCompatibility: { ...draft.rigCompatibility },
      license: { ...draft.license },
      playability: evaluatePlayability(draft, rig),
      bundle: evaluateBundle(draft),
    };
  });
  return {
    entries,
    stats: summarizeCatalog(entries, deduped.duplicateCount),
    duplicateCount: deduped.duplicateCount,
    diagnostics,
    rig: rig ?? null,
  };
}

export function findCatalogReferences(
  catalog: Pick<UnifiedMotionCatalog, 'entries'>,
  reference: string,
): UnifiedMotionCatalogEntry[] {
  return catalog.entries.filter((entry) =>
    entry.id === reference || entry.legacyIds.includes(reference));
}

/**
 * 解析身份但不替调用方判定可播放性；playability 由当前 rig/access 另行检查。
 * 精确 ID 优先于 legacy 别名，保护 `motion.nod` 等旧程序化 ID 不被后来的别名抢占；
 * 多个精确 ID 或多个无主别名冲突时返回 undefined，要求 catalogKey/指纹消歧。
 */
export function resolveCatalogReference(
  catalog: Pick<UnifiedMotionCatalog, 'entries'>,
  reference: string,
): UnifiedMotionCatalogEntry | undefined {
  // 旧 motion:<fileRef> 是旧播放链的身份，优先由实际旧记录/别名承接；
  // 不允许另一个 descriptor 用同名字段抢占它。普通 ID 仍走精确匹配优先。
  const legacyCandidates = catalog.entries.filter((entry) =>
    entry.provenance === 'legacy-record' &&
    (entry.id === reference || entry.legacyIds.includes(reference)));
  if (reference.startsWith('motion:') && legacyCandidates.length > 0) {
    return legacyCandidates.length === 1 ? legacyCandidates[0] : undefined;
  }
  const exact = catalog.entries.filter((entry) => entry.id === reference);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  const aliases = catalog.entries.filter((entry) => entry.legacyIds.includes(reference));
  return aliases.length === 1 ? aliases[0] : undefined;
}

export function sourceKindOf(value: unknown): UnifiedSourceKind | 'unknown' {
  return value === 'procedural' || value === 'vrma' || value === 'behavior' ||
    value === 'pose' || value === 'embedded' ? value : 'unknown';
}
