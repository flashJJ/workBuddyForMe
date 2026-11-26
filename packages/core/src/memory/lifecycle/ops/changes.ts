import {
  createMemoryEventRepository,
  createMemoryWorkspaceEventRepository,
  type DatabaseInstance,
  type MemoryChangeEventRow,
} from '@wbfm/database';
import type { MemoryChangeEntry, MemoryWorkspaceEvent } from '@wbfm/shared/types';

/** v5.5：变更追溯查询参数（assistantId 由调用方传入仓储） */
export interface MemoryChangeOptions {
  since?: string;
  limit?: number;
  source?: 'all' | 'memory' | 'workspace';
}

export const MEMORY_CHANGE_DEFAULT_SINCE = '1970-01-01T00:00:00.000Z';

export function resolveChangeLimit(limit?: number): number {
  return Math.max(1, Math.min(200, Math.trunc(limit ?? 50)));
}

/** v5.5：绑定数据库的变更追溯读取器（只读，按助手隔离） */
export function createMemoryChangesReader(db: DatabaseInstance) {
  const eventRepo = createMemoryEventRepository(db);
  const workspaceEventRepo = createMemoryWorkspaceEventRepository(db);
  return (assistantId: string, options: MemoryChangeOptions = {}): MemoryChangeEntry[] => {
    const since = options.since ?? MEMORY_CHANGE_DEFAULT_SINCE;
    const limit = resolveChangeLimit(options.limit);
    const source = options.source ?? 'all';
    const memoryRows =
      source === 'workspace' ? [] : eventRepo.listChangesSince(assistantId, since, limit);
    const workspaceRows =
      source === 'memory' ? [] : workspaceEventRepo.listSince(assistantId, since, limit);
    return listMemoryChanges({ memory: memoryRows, workspace: workspaceRows }, limit);
  };
}

/**
 * v5.5：记忆审计与工作区审计归一化为统一变更流。
 * 排序：时间倒序；同一时刻先 memory 后 workspace，再按各自事件 id 倒序。
 */
export function listMemoryChanges(
  rows: { memory: MemoryChangeEventRow[]; workspace: MemoryWorkspaceEvent[] },
  limit: number,
): MemoryChangeEntry[] {
  const ranked = [
    ...rows.memory.map((row) => ({
      at: row.createdAt,
      rank: 0,
      id: row.id,
      entry: toMemoryEntry(row),
    })),
    ...rows.workspace.map((row) => ({
      at: row.createdAt,
      rank: 1,
      id: Number(row.id),
      entry: toWorkspaceEntry(row),
    })),
  ];
  ranked.sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return b.id - a.id;
  });
  return ranked.slice(0, Math.max(1, limit)).map((item) => item.entry);
}

function toMemoryEntry(row: MemoryChangeEventRow): MemoryChangeEntry {
  const entry: MemoryChangeEntry = {
    source: 'memory',
    at: row.createdAt,
    actor: row.actor,
    action: row.action,
    summary: excerpt(row.content),
    memoryId: row.memoryId,
    version: row.version,
  };
  if (row.sourceConversationId) entry.conversationId = row.sourceConversationId;
  if (row.sourceMessageId) entry.messageId = row.sourceMessageId;
  return entry;
}

function toWorkspaceEntry(row: MemoryWorkspaceEvent): MemoryChangeEntry {
  const entry: MemoryChangeEntry = {
    source: 'workspace',
    at: row.createdAt,
    actor: row.actor,
    action: row.action,
    summary: row.path ?? row.action,
  };
  if (row.path) entry.path = row.path;
  return entry;
}

function excerpt(content: string): string {
  const trimmed = content.trim();
  return trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed;
}
