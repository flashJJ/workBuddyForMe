/** 自我记忆仓储输入/分页类型与 LIKE 转义（批次 19 从 self-memory-repo.ts 外提，守 260 行预警） */
import type {
  SelfMemory,
  SelfMemoryKind,
  SelfMemorySource,
  SelfMemoryStatus,
} from '@wbfm/shared/types';

export interface SelfMemoryAddFields {
  selfKey: string;
  kind: SelfMemoryKind;
  content: string;
  importance?: number;
  confidence?: number;
  status?: SelfMemoryStatus;
  source?: SelfMemorySource;
  sourceConversationId?: string | null;
  sourceMessageId?: string | null;
  subjectKey?: string | null;
  occurredAt?: string | null;
  reviewRequired?: boolean;
}

export interface SelfMemoryUpdateFields {
  content?: string;
  importance?: number;
  confidence?: number;
  status?: SelfMemoryStatus;
  subjectKey?: string | null;
  reviewRequired?: boolean;
}

export interface SelfMemoryListOptions {
  status?: SelfMemoryStatus;
  kind?: SelfMemoryKind;
  limit?: number;
}

/** v5.9 面板分页：搜索 + 排序 + 偏移 */
export interface SelfMemoryPageOptions extends SelfMemoryListOptions {
  search?: string;
  sort?: 'recent' | 'importance';
  offset?: number;
}

export interface SelfMemoryPage {
  memories: SelfMemory[];
  total: number;
  nextOffset: number | null;
}

/** LIKE 通配符转义（配合 ESCAPE '\'） */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
