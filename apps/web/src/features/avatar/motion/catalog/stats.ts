import {
  ACCESS_VALUES,
  DISTRIBUTIONS,
  REVIEW_VALUES,
  SOURCE_KINDS,
} from './constants';
import type {
  CatalogCountMap,
  UnifiedCatalogDiagnostic,
  UnifiedMotionCatalogEntry,
  UnifiedMotionCatalogStats,
} from './types';

function zeroCounts<T extends string>(values: readonly T[]): CatalogCountMap<T> {
  return Object.fromEntries(values.map((value) => [value, 0])) as CatalogCountMap<T>;
}

export function summarizeCatalog(
  entries: readonly UnifiedMotionCatalogEntry[],
  duplicateCount: number,
): UnifiedMotionCatalogStats {
  const bySourceKind = zeroCounts(SOURCE_KINDS);
  const byDistribution = zeroCounts(DISTRIBUTIONS);
  const byReviewStatus = zeroCounts(REVIEW_VALUES);
  const playableByAccess = zeroCounts(ACCESS_VALUES);
  for (const entry of entries) {
    bySourceKind[entry.sourceKind] += 1;
    byDistribution[entry.distribution] += 1;
    byReviewStatus[entry.reviewStatus] += 1;
    for (const access of ACCESS_VALUES) {
      if (entry.playability[access].ok) playableByAccess[access] += 1;
    }
  }
  return {
    total: entries.length,
    duplicateCount,
    bySourceKind,
    byDistribution,
    byReviewStatus,
    playableByAccess,
  };
}

export function diagnostic(
  index: number,
  source: UnifiedCatalogDiagnostic['source'],
  code: UnifiedCatalogDiagnostic['code'] = 'invalid-record',
): UnifiedCatalogDiagnostic {
  return { index, source, code };
}
