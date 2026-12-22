import { buildTrigramQuery } from '@wbfm/database';
import {
  OPERATOR_SEARCH_FTS_LIMIT,
  OPERATOR_SEARCH_FTS_MAX_TERMS,
  OPERATOR_SEARCH_MAX_ITEMS,
  OPERATOR_SEARCH_SCAN_LIMIT,
} from '@wbfm/shared/constants';
import type { ServiceDeps } from '../../services/base/deps';

/**
 * v5.14/v5.20：跨会话片段检索数据源（FTS trigram 分轮召回 + 最近消息扫描）。
 * 从 operator-search 拆出守行数门禁；选项只读取 query / conversationId。
 */

export interface OperatorSearchSourceOptions {
  query: string;
  conversationId?: string;
}

export interface RawMessageRow {
  id: string;
  conversation_id: string;
  assistant_id: string;
  title: string;
  content: string;
  created_at: string;
}

/** FTS 召回：查询 ≥3 字时用 trigram 候选；表缺失或查询构造失败时返回空 */
function searchByFts(
  deps: ServiceDeps,
  options: OperatorSearchSourceOptions,
  sinceIso: string,
  excludedConversations: string[] = [],
): RawMessageRow[] {
  const match = buildTrigramQuery(options.query, OPERATOR_SEARCH_FTS_MAX_TERMS);
  if (!match) return [];
  // 上一轮已覆盖的会话不再参与，避免单个长会话占满 top-N 后把其他会话挤出候选
  const exclusion = excludedConversations.length
    ? `AND m.conversation_id NOT IN (${excludedConversations
        .map((_, index) => `@c${index}`)
        .join(',')})`
    : '';
  const params: Record<string, unknown> = {
    match,
    since: sinceIso,
    exclude: options.conversationId ?? '',
    limit: OPERATOR_SEARCH_FTS_LIMIT,
  };
  excludedConversations.forEach((id, index) => {
    params[`c${index}`] = id;
  });
  try {
    return deps.db
      .prepare(
        `SELECT m.id, m.conversation_id, c.assistant_id, c.title, m.content, m.created_at
           FROM messages_fts
           JOIN messages m ON m.rowid = messages_fts.rowid
           JOIN conversations c ON c.id = m.conversation_id
          WHERE messages_fts MATCH @match
            AND m.role = 'user'
            AND m.created_at >= @since
            AND m.conversation_id <> @exclude
            ${exclusion}
            AND length(m.content) BETWEEN 4 AND 2000
          ORDER BY bm25(messages_fts)
          LIMIT @limit`,
      )
      .all(params) as RawMessageRow[];
  } catch (error) {
    console.warn(
      `[wbfm] 消息 FTS 检索失败，回退 2-gram 扫描：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return [];
  }
}

/**
 * 分轮召回：bm25 偏爱短文档，单个长会话可能占满 80 条候选。
 * 每轮把已出现的会话排除后再取下一批，直到凑够目标条数、结果不足一页或达到轮数上限。
 */
export function searchFtsRounds(
  deps: ServiceDeps,
  options: OperatorSearchSourceOptions,
  sinceIso: string,
): RawMessageRow[] {
  const rows: RawMessageRow[] = [];
  const conversations = new Set<string>();
  for (let round = 0; round < 3; round += 1) {
    const batch = searchByFts(deps, options, sinceIso, [...conversations]);
    if (batch.length === 0) break;
    rows.push(...batch);
    for (const row of batch) conversations.add(row.conversation_id);
    if (batch.length < OPERATOR_SEARCH_FTS_LIMIT) break;
    if (conversations.size >= OPERATOR_SEARCH_MAX_ITEMS) break;
  }
  return rows;
}

/** 2-gram 保底：最近 90 天最多 600 条用户消息 */
export function searchByScan(
  deps: ServiceDeps,
  options: OperatorSearchSourceOptions,
  sinceIso: string,
): RawMessageRow[] {
  return deps.db
    .prepare(
      `SELECT m.id, m.conversation_id, c.assistant_id, c.title, m.content, m.created_at
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
        WHERE m.role = 'user'
          AND m.created_at >= ?
          AND m.conversation_id <> ?
          AND length(m.content) BETWEEN 4 AND 2000
        ORDER BY m.created_at DESC
        LIMIT ?`,
    )
    .all(
      sinceIso,
      options.conversationId ?? '',
      OPERATOR_SEARCH_SCAN_LIMIT,
    ) as RawMessageRow[];
}
