import { refreshDescriptor } from './descriptors';
import type { MotionDraft } from './types';

export function referenceIds(draft: MotionDraft): Set<string> {
  return new Set([draft.id, ...draft.legacyIds]);
}

function sameScope(a: MotionDraft, b: MotionDraft): boolean {
  return a.sourceKind === b.sourceKind && a.distribution === b.distribution;
}

function overlaps(a: MotionDraft, b: MotionDraft): boolean {
  const ids = referenceIds(a);
  return [...referenceIds(b)].some((id) => ids.has(id));
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const SCALAR_FIELDS = ['usage', 'reviewStatus', 'loopQuality'] as const;

/** 合并同一文件的多来源元数据；两个明确值冲突时不猜测谁更新。 */
export function mergeDraft(target: MotionDraft, source: MotionDraft): boolean {
  let conflict = false;
  const mark = (code: string) => {
    if (!target.issues.includes(code)) target.issues.push(code);
    conflict = true;
  };
  for (const key of SCALAR_FIELDS) {
    const targetValue: unknown = target[key];
    const sourceValue: unknown = source[key];
    if (target.provided.has(key) && source.provided.has(key) && targetValue !== sourceValue) {
      mark('metadata-conflict');
    } else if (!target.provided.has(key) && source.provided.has(key)) {
      (target as unknown as Record<string, unknown>)[key] = sourceValue;
    }
  }
  for (const key of ['license', 'rigCompatibility'] as const) {
    if (target.provided.has(key) && source.provided.has(key) && !sameValue(target[key], source[key])) {
      mark('metadata-conflict');
    } else if (!target.provided.has(key) && source.provided.has(key)) {
      (target as unknown as Record<string, unknown>)[key] = source[key];
    }
  }
  if (target.provided.has('access') && source.provided.has('access') &&
      !sameValue([...target.access].sort(), [...source.access].sort())) {
    mark('metadata-conflict');
  } else if (!target.provided.has('access') && source.provided.has('access')) {
    target.access = [...source.access];
  }

  target.legacyIds = [...new Set([...target.legacyIds, ...source.legacyIds, source.id])]
    .filter((id) => id !== target.id);
  target.sourceIds = [...new Set([...target.sourceIds, ...source.sourceIds, source.id])]
    .filter((id) => id !== target.id);
  target.issues = [...new Set([...target.issues, ...source.issues])];
  target.metadataValid = target.metadataValid && source.metadataValid && !conflict;
  if (conflict) target.metadataValid = false;
  target.provided = new Set([...target.provided, ...source.provided]);
  target.descriptor ??= source.descriptor;
  target.name ??= source.name;
  target.fileRef ??= source.fileRef;
  target.checksum ??= source.checksum;
  target.byteLength ??= source.byteLength;
  target.durationMs ??= source.durationMs;
  target.sourceUrl ??= source.sourceUrl;
  target.author ??= source.author;
  return !conflict;
}

function identityConflict(a: MotionDraft, b: MotionDraft, checksumMatch: boolean): boolean {
  if (checksumMatch) return false;
  if (a.checksum && b.checksum && a.checksum !== b.checksum) return true;
  return Boolean(a.fileRef && b.fileRef && a.fileRef !== b.fileRef);
}

function markIdentityConflict(draft: MotionDraft): void {
  if (!draft.issues.includes('identity-conflict')) draft.issues.push('identity-conflict');
  draft.metadataValid = false;
}

export interface DedupResult {
  drafts: MotionDraft[];
  duplicateCount: number;
}

/**
 * 仅在相同 sourceKind+distribution 内合并：
 * - 同合法 SHA-256：即使 id/name/fileRef 不同也视为同一文件；
 * - ID/legacy 相交且无指纹/fileRef 冲突：合并，保留旧 id；
 * - 同 ID 但不同 SHA 或 fileRef：均保留并标记冲突；
 * - 不同 sourceKind/distribution 或仅同名：绝不合并。
 */
export function dedupeDrafts(input: readonly MotionDraft[]): DedupResult {
  const parent = input.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[index] !== index) {
      const next = parent[index]!;
      parent[index] = root;
      index = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };

  // 先在原始记录之间标冲突；带 identity-conflict 的记录不参与任何合并。
  for (let i = 0; i < input.length; i += 1) {
    for (let j = i + 1; j < input.length; j += 1) {
      const a = input[i]!;
      const b = input[j]!;
      if (!sameScope(a, b) || !overlaps(a, b)) continue;
      const checksumMatch = Boolean(a.checksum && b.checksum && a.checksum === b.checksum);
      if (!checksumMatch && identityConflict(a, b, checksumMatch)) {
        markIdentityConflict(a);
        markIdentityConflict(b);
      }
    }
  }

  // 同 SHA 或 ID/legacy 关系构成可合并连通分量；x/y/x 的顺序不再影响结果。
  for (let i = 0; i < input.length; i += 1) {
    for (let j = i + 1; j < input.length; j += 1) {
      const a = input[i]!;
      const b = input[j]!;
      if (a.issues.includes('identity-conflict') || b.issues.includes('identity-conflict')) continue;
      if (!sameScope(a, b)) continue;
      const idOverlap = overlaps(a, b);
      const checksumMatch = Boolean(a.checksum && b.checksum && a.checksum === b.checksum);
      if (!idOverlap && !checksumMatch) continue;
      if (!checksumMatch && identityConflict(a, b, checksumMatch)) continue;
      union(i, j);
    }
  }

  const groups = new Map<number, number[]>();
  input.forEach((_, index) => {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(index);
    groups.set(root, group);
  });
  const output: MotionDraft[] = [];
  let duplicateCount = 0;
  for (const indexes of groups.values()) {
    const target = input[indexes[0]!]!;
    for (const index of indexes.slice(1)) {
      mergeDraft(target, input[index]!);
      refreshDescriptor(target);
      duplicateCount += 1;
    }
    output.push(target);
  }
  return { drafts: output, duplicateCount };
}

export function assignCatalogKeys(drafts: MotionDraft[]): void {
  const idCounts = new Map<string, number>();
  for (const draft of drafts) idCounts.set(draft.id, (idCounts.get(draft.id) ?? 0) + 1);
  const used = new Set<string>();

  // 先为所有唯一原始 ID 保留精确键，避免同 ID 多文件的 SHA 后缀抢占另一行的真实 ID。
  drafts.forEach((draft) => {
    if ((idCounts.get(draft.id) ?? 0) !== 1) return;
    draft.catalogKey = draft.id;
    used.add(draft.id);
  });
  drafts.forEach((draft, index) => {
    if ((idCounts.get(draft.id) ?? 0) === 1) return;
    const suffix = draft.checksum ?? draft.fileRef ?? `row-${index + 1}`;
    const base = `${draft.id}#${suffix}`;
    let key = base;
    let n = 2;
    while (used.has(key)) key = `${base}-${n++}`;
    used.add(key);
    draft.catalogKey = key;
  });
}
