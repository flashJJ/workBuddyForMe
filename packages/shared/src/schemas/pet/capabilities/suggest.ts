/**
 * v6.3 M3b：未知能力 id 的候选推荐（P1-3 失败自愈）。
 *
 * 纯函数：包含关系优先，其次编辑距离；只给候选，不改写调用方的指令。
 */
import type { MissingCapabilityKind } from './missing';
import type { PetCapabilityManifest } from './schema';

export interface CapabilitySuggestion {
  kind: MissingCapabilityKind | 'slot' | 'program';
  id: string;
  candidates: string[];
}

/** 按相似度取最接近的 id；大小写不敏感，去重，最多 limit 个 */
export function closestIds(values: readonly string[], query: string, limit = 3): string[] {
  const target = query.trim().toLowerCase();
  if (!target) return [];
  const scored = new Map<string, number>();
  for (const value of values) {
    const candidate = value.trim();
    if (!candidate || candidate.toLowerCase() === target) continue;
    const lower = candidate.toLowerCase();
    const contains = lower.includes(target) || target.includes(lower);
    const distance = levenshtein(lower, target);
    // 包含关系优先于纯编辑距离（例如 wav 命中 wave）
    const score = contains ? distance / 4 : distance + 1;
    const existing = scored.get(candidate);
    if (existing === undefined || score < existing) scored.set(candidate, score);
  }
  return [...scored.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, limit))
    .map(([value]) => value);
}

/** 按缺失能力的 kind 从清单里各取候选 */
export function suggestCapabilityIds(
  manifest: PetCapabilityManifest,
  missing: readonly { kind: MissingCapabilityKind | 'slot'; id: string }[],
  limit = 3,
): CapabilitySuggestion[] {
  const pools: Record<CapabilitySuggestion['kind'], readonly string[]> = {
    motion: manifest.motions.map((item) => item.id),
    pose: manifest.poses,
    expression: manifest.expressions,
    prop: manifest.props.map((item) => item.id),
    seat: manifest.props.filter((item) => item.seat === true).map((item) => item.id),
    scene: manifest.scenes.map((item) => item.id),
    camera: manifest.stage.camera,
    lighting: manifest.stage.lighting,
    slot: manifest.stage.slots,
    program: [],
  };
  const seen = new Set<string>();
  const result: CapabilitySuggestion[] = [];
  for (const item of missing) {
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const candidates = closestIds(pools[item.kind] ?? [], item.id, limit);
    if (candidates.length > 0) result.push({ kind: item.kind, id: item.id, candidates });
  }
  return result;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1]! + 1,
        previous[j]! + 1,
        previous[j - 1]! + cost,
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}
