import { getMeta, setMeta, type DatabaseInstance } from '@wbfm/database';

const KEY = 'backup.meetingMemoryImportedGrants';
const VERSION = 3;

/** memoryId -> assistantId -> 恢复时写入的 created_at */
type GrantMap = Record<string, Record<string, string>>;

interface GrantState {
  version: typeof VERSION;
  grants: GrantMap;
}

export interface ImportedGrantTracker {
  imported: (memoryId: string) => ReadonlyMap<string, string>;
  memoryIds: () => string[];
  track: (memoryId: string, assistantId: string, createdAt: string) => void;
  /** 新全量以自身覆盖范围重建基线，丢弃完全缺席的旧记忆跟踪。 */
  retainMemories: (memoryIds: ReadonlySet<string>) => void;
  save: () => void;
}

function empty(): GrantState {
  return { version: VERSION, grants: {} };
}

function isGrantMap(value: unknown): value is GrantMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every((byAssistant) => {
    if (!byAssistant || typeof byAssistant !== 'object' || Array.isArray(byAssistant)) return false;
    return Object.values(byAssistant).every((createdAt) => typeof createdAt === 'string');
  });
}

function read(db: DatabaseInstance): GrantState {
  const raw = getMeta(db, KEY);
  if (!raw) return empty();
  try {
    const parsed = JSON.parse(raw) as Partial<GrantState>;
    if (parsed.version !== VERSION || !isGrantMap(parsed.grants)) return empty();
    return { version: VERSION, grants: parsed.grants };
  } catch {
    // 状态损坏时按空集合处理：宁可不撤回，也不能误删本地授权。
    return empty();
  }
}

/**
 * 跨恢复链保留“本设备由归档导入的授权”来源记录。
 * chainId 仅用于启用持久化；全量/增量的对账范围由调用方另行限制。
 */
export function createImportedGrantTracker(
  db: DatabaseInstance,
  chainId: string | undefined,
): ImportedGrantTracker {
  if (!chainId) {
    return {
      imported: () => new Map(), memoryIds: () => [], track: () => undefined,
      retainMemories: () => undefined, save: () => undefined,
    };
  }
  const state = read(db);
  return {
    imported: (memoryId) => new Map(Object.entries(state.grants[memoryId] ?? {})),
    memoryIds: () => Object.keys(state.grants),
    track: (memoryId, assistantId, createdAt) => {
      const byAssistant = state.grants[memoryId] ?? {};
      byAssistant[assistantId] = createdAt;
      state.grants[memoryId] = byAssistant;
    },
    retainMemories: (memoryIds) => {
      for (const memoryId of Object.keys(state.grants)) {
        if (!memoryIds.has(memoryId)) delete state.grants[memoryId];
      }
    },
    save: () => setMeta(db, KEY, JSON.stringify(state)),
  };
}
