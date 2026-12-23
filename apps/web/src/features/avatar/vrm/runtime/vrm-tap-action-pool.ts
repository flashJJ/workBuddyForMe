import type { MotionEntry } from '../../motion/motion-segments';
import type { ProceduralGestureKind } from '../../performance/gesture';
import { BUILTIN_MOTION_RECORDS } from '../../motion/builtin-booth';

/** v7.13 点击动作池 v1：精选内置上半身动作 + 已导入 VRMA 条目 + 程序化兜底。 */
const RECENT_LIMIT = 4;
const IMPORTED_WEIGHT = 2;
/** v7.34：内置 VRMA 点击池只取短时手势/反应，避免点击随机播长演出/移动/坐地/踏台动作。 */
const BUILTIN_TAP_MAX_MS = 12_000;
const BUILTIN_TAP_EXCLUDED_IDS = new Set([
  'vrma:booth-002_dogeza',
  'vrma:booth-003_humidai',
  'vrma:booth-r2-926-sit-nod',
  'vrma:booth-r2-926-sit-smile',
]);

export interface TapMotionOption {
  id: string;
  weight: number;
}

/** v7.34：内置 VRMA 点击池（BOOTH + 自创；按 usage/duration 过滤，后续新增内置记录自动纳入）。 */
export const TAP_VRMA_POOL: readonly TapMotionOption[] = BUILTIN_MOTION_RECORDS
  .filter((record) =>
    (record.usage === 'gesture' || record.usage === 'reaction') &&
    record.durationMs > 0 &&
    record.durationMs <= BUILTIN_TAP_MAX_MS &&
    !BUILTIN_TAP_EXCLUDED_IDS.has(record.canonicalId))
  .map((record) => ({ id: record.canonicalId, weight: 1 }));

/** 只放已评审安全的上半身/轻量动作；hands-front/pocket/crossed 与工作循环姿态不入点击池。 */
export const TAP_MOTION_POOL: readonly TapMotionOption[] = [
  { id: 'motion.shy', weight: 3 },
  { id: 'motion.react-flinch', weight: 2 },
  { id: 'motion.cover-mouth', weight: 2 },
  { id: 'motion.tilt', weight: 2 },
  { id: 'motion.head-tilt-curious', weight: 2 },
  { id: 'motion.nod', weight: 2 },
  { id: 'motion.wave', weight: 2 },
  { id: 'motion.nod-double', weight: 1 },
  { id: 'motion.nod-slow', weight: 1 },
  { id: 'motion.wave-left', weight: 1 },
  { id: 'motion.look-around', weight: 1 },
  { id: 'motion.glance', weight: 1 },
  { id: 'motion.shake', weight: 1 },
  { id: 'motion.stretch-up', weight: 1 },
  { id: 'motion.clap', weight: 1 },
  { id: 'motion.think', weight: 1 },
  { id: 'motion.offer-hand', weight: 1 },
  { id: 'motion.palm-up', weight: 1 },
  { id: 'motion.salute', weight: 1 },
  { id: 'motion.yawn', weight: 1 },
  { id: 'motion.bow', weight: 1 },
  { id: 'motion.hug', weight: 1 },
];

const GESTURE_POOL: readonly { kind: ProceduralGestureKind; weight: number }[] = [
  { kind: 'nod', weight: 1 },
  { kind: 'tilt', weight: 1 },
];

export interface TapReactionHost {
  motionDuration(id: string): number;
  playReactionTimed(id: string, durationMs: number): boolean;
  importedGestureEntries(): readonly MotionEntry[];
  playImportedClip(clip: MotionEntry['loopClip']): boolean;
  /** v7.34：内置 VRMA（vrma:*）点击播放；缺省时不进入候选池（旧控制器/Live2D 保持原行为）。 */
  playBuiltinVrma?(id: string): boolean;
  playGesture(kind: ProceduralGestureKind): void;
  nudgeHead(): void;
  blink(): void;
}

type TapCandidate =
  | { id: string; kind: 'motion'; weight: number; duration: number }
  | { id: string; kind: 'imported'; weight: number; entry: MotionEntry; entryIndex: number }
  | { id: string; kind: 'vrma'; weight: number }
  | { id: string; kind: 'gesture'; weight: number; gesture: ProceduralGestureKind };

function importedEntryId(entry: MotionEntry, index: number): string {
  return entry.key ? `motion:${entry.key}` : `clip:${entry.loopClip.name || index}`;
}

/** 按当前模型可用动作组装候选池：缺失的 motion / 已导入条目全部跳过。 */
export function collectTapCandidates(host: TapReactionHost): TapCandidate[] {
  const out: TapCandidate[] = [];
  for (const option of TAP_MOTION_POOL) {
    const duration = host.motionDuration(option.id);
    if (duration > 0) out.push({ id: option.id, kind: 'motion', weight: option.weight, duration });
  }
  if (host.playBuiltinVrma) {
    for (const option of TAP_VRMA_POOL) {
      out.push({ id: option.id, kind: 'vrma', weight: option.weight });
    }
  }
  host.importedGestureEntries().forEach((entry, entryIndex) => {
    out.push({
      id: `imported:${importedEntryId(entry, entryIndex)}`,
      kind: 'imported',
      weight: IMPORTED_WEIGHT,
      entry,
      entryIndex,
    });
  });
  for (const gesture of GESTURE_POOL) {
    out.push({ id: `gesture:${gesture.kind}`, kind: 'gesture', weight: gesture.weight, gesture: gesture.kind });
  }
  return out;
}

/** 近期去重后的加权抽取；池子太小或全在近期时退化回全池，保证永远有可播项。 */
export function pickWeightedTapCandidate<T extends { id: string; weight: number }>(
  candidates: readonly T[],
  recent: readonly string[],
  rng: () => number,
): T | null {
  if (candidates.length === 0) return null;
  const fresh = candidates.filter((candidate) => !recent.includes(candidate.id));
  const pool = fresh.length > 0 ? fresh : candidates;
  const total = pool.reduce((sum, candidate) => sum + candidate.weight, 0);
  if (!(total > 0)) return pool[0] ?? null;
  let roll = Math.max(0, Math.min(0.999999, rng())) * total;
  for (const candidate of pool) {
    roll -= candidate.weight;
    if (roll < 0) return candidate;
  }
  return pool[pool.length - 1] ?? null;
}

export class TapActionRouter {
  private recent: string[] = [];
  private lastPlayedId: string | null = null;

  constructor(private readonly rng: () => number = Math.random) {}

  get lastId(): string | null {
    return this.lastPlayedId;
  }

  get recentIds(): readonly string[] {
    return this.recent;
  }

  /** 播一个候选；选中但播放失败（动作缺失等）会自动换下一个。 */
  play(host: TapReactionHost): string | null {
    let candidates = collectTapCandidates(host);
    let guard = 0;
    while (candidates.length > 0 && guard < 16) {
      guard += 1;
      const chosen = pickWeightedTapCandidate(candidates, this.recent, this.rng);
      if (!chosen) break;
      let played = false;
      if (chosen.kind === 'motion') played = host.playReactionTimed(chosen.id, chosen.duration);
      else if (chosen.kind === 'imported') played = host.playImportedClip(chosen.entry.loopClip);
      else if (chosen.kind === 'vrma') played = host.playBuiltinVrma?.(chosen.id) ?? false;
      else {
        host.playGesture(chosen.gesture);
        played = true;
      }
      if (played) {
        this.recent = [...this.recent.filter((id) => id !== chosen.id), chosen.id].slice(-RECENT_LIMIT);
        this.lastPlayedId = chosen.id;
        return chosen.id;
      }
      candidates = candidates.filter((candidate) => candidate.id !== chosen.id);
    }
    return null;
  }

  reset(): void {
    this.recent = [];
    this.lastPlayedId = null;
  }
}
