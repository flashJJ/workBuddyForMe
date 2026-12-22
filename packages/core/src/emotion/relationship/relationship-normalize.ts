/** 关系块宽容归一化（批次 23 从 relationship-kernel.ts 外提，守 260 行预警） */
import { RELATIONSHIP_LEVEL_MAX } from '@wbfm/shared/constants';
import {
  createDefaultRelationshipBlock,
  type RelationshipBlock,
  type RelationshipLevelValue,
} from '@wbfm/shared/schemas';

/** M1 接 shared zod：把任意输入宽容归一化为合法块（坏数据回落默认值，不抛错） */
export function normalizeRelationshipBlock(value: unknown): RelationshipBlock {
  const fallback = createDefaultRelationshipBlock();
  if (typeof value !== 'object' || value === null) return fallback;
  const src = value as Record<string, unknown>;
  const level = (v: unknown): RelationshipLevelValue =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= RELATIONSHIP_LEVEL_MAX
      ? (v as RelationshipLevelValue)
      : fallback.levelFloor;
  const day = (v: unknown): string | null =>
    typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  const gainSrc =
    typeof src.dailyGain === 'object' && src.dailyGain !== null
      ? (src.dailyGain as Record<string, unknown>)
      : {};
  return {
    levelFloor: level(src.levelFloor),
    highestLevelEver: level(src.highestLevelEver),
    lastPositiveDay: day(src.lastPositiveDay),
    lastFloorDownAt: day(src.lastFloorDownAt),
    dailyGain: {
      dayKey: typeof gainSrc.dayKey === 'string' ? gainSrc.dayKey : '',
      intimacy:
        typeof gainSrc.intimacy === 'number' && gainSrc.intimacy >= 0
          ? gainSrc.intimacy
          : 0,
      trust:
        typeof gainSrc.trust === 'number' && gainSrc.trust >= 0
          ? gainSrc.trust
          : 0,
    },
  };
}
