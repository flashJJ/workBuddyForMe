import { ApiError } from '@wbfm/shared/errors';
import type { DatabaseInstance } from '@wbfm/database';
import {
  restoreSelfTables,
  type SelfTableCounts,
  type SelfTrackPayloadRows,
} from './restore-self-tables';

/**
 * v5.11 自我轨（self.json）读取与恢复编排。
 * 旧归档缺该文件时调用方直接跳过，不报错。
 */

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function readSelfTrackPayload(buf: Buffer): SelfTrackPayloadRows {
  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString('utf-8'));
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'self.json 解析失败，归档可能已损坏');
  }
  if (Array.isArray(parsed) || typeof parsed !== 'object' || parsed === null) {
    throw new ApiError('VALIDATION_ERROR', 'self.json 结构不正确，归档可能已损坏');
  }
  const data = parsed as Record<string, unknown>;
  return {
    selves: listOf(data.selves),
    memories: listOf(data.memories),
    desires: listOf(data.desires),
    reflections: listOf(data.reflections),
    strategies: listOf(data.strategies),
    dates: listOf(data.dates),
  };
}

export function restoreSelfTrack(
  db: DatabaseInstance,
  payload: SelfTrackPayloadRows,
): SelfTableCounts {
  return restoreSelfTables(db, payload);
}

/** 恢复后总条数（用于进度与核对） */
export function selfTrackTotal(counts: SelfTableCounts): number {
  return Object.values(counts).reduce((sum, item) => sum + item.imported + item.skipped, 0);
}

/** 实际写入条数（用户可见计数） */
export function selfTrackImported(counts: SelfTableCounts): number {
  return Object.values(counts).reduce((sum, item) => sum + item.imported, 0);
}

/** 备份内的自我归属键（用于提示「需要在设置中选中对应形象」） */
export function restoredSelfKeys(payload: SelfTrackPayloadRows): string[] {
  const keys = new Set<string>();
  for (const raw of payload.selves) {
    const key = (raw as { selfKey?: unknown }).selfKey;
    if (typeof key === 'string' && key) keys.add(key);
  }
  return [...keys];
}
