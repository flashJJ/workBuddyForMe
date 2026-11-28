import type { DatabaseInstance } from '../../../client';
import { createSelfProfileRepository } from './self-profile-repo';
import { createSelfMemoryRepository } from './self-memory-repo';
import { createSelfDesireRepository } from './self-desire-repo';
import { createSelfReflectionRepository } from './self-reflection-repo';
import { createSelfStrategyRepository } from './self-strategy-repo';
import { createSelfEventRepository } from './self-event-repo';
import { createSelfDateRepository } from './self-date-repo';

export * from './self-profile-repo';
export * from './self-memory-repo';
export * from './self-desire-repo';
export * from './self-reflection-repo';
export * from './self-strategy-repo';
export * from './self-event-repo';
export * from './self-date-repo';
export * from './self-mappers';

/** v5.8 自我体系仓储门面：按实体分组，避免单个对象方法过多。 */
export function createSelfRepository(db: DatabaseInstance) {
  return {
    profile: createSelfProfileRepository(db),
    memories: createSelfMemoryRepository(db),
    desires: createSelfDesireRepository(db),
    reflections: createSelfReflectionRepository(db),
    strategies: createSelfStrategyRepository(db),
    events: createSelfEventRepository(db),
    dates: createSelfDateRepository(db),
  };
}

export type SelfRepository = ReturnType<typeof createSelfRepository>;
