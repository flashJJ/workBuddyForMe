import {
  buildTrigramQuery,
  createAssistantRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import {
  OPERATOR_SEARCH_FTS_LIMIT,
  OPERATOR_SEARCH_FTS_MAX_TERMS,
  OPERATOR_SEARCH_ITEM_MAX_CHARS,
  OPERATOR_SEARCH_MAX_CHARS,
  OPERATOR_SEARCH_MAX_ITEMS,
  OPERATOR_SEARCH_MIN_OVERLAP,
  OPERATOR_SEARCH_SCAN_LIMIT,
  OPERATOR_SEARCH_WINDOW_DAYS,
} from '@wbfm/shared/constants';
import type { AppSettings } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { clip, firstSentence, relativeLabel } from './operator-shared';

/**
 * v5.12 按需细看：按当前用户消息，在最近 90 天的跨会话用户消息里找相似片段。
 * v5.14：先走 messages_fts（trigram）召回，再用 2-gram 重排；查询过短
 * （不足 2 个 2-gram）直接返回空，FTS 无有效结果时回退最近消息扫描。
 * v5.21：只召回用户侧原话——若把助手旧回答也召回，已被用户反驳的规则会经由
 * 她自己的上一轮回答再次进入 system，让「已反驳但仍被引用」看起来像没生效。
 */

export interface OperatorSearchOptions {
  query: string;
  /** 当前会话：已在上下文里，检索时排除 */
  conversationId?: string;
  now?: Date;
  limit?: number;
  settings?: AppSettings;
}

export interface OperatorSnippet {
  assistantName: string;
  conversationId: string;
  /** v5.20：命中消息 id，供前端精确跳到那段话 */
  messageId: string;
  title: string;
  at: string;
  content: string;
}

interface RawMessageRow {
  id: string;
  conversation_id: string;
  assistant_id: string;
  title: string;
  content: string;
  created_at: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** 常见双字组合不参与相似度，避免“什么/怎么/可以”把无关消息排到前面 */
const NOISE_BIGRAMS = new Set([
  '什么', '怎么', '可以', '我们', '你们', '他们', '一下', '这个', '那个',
  '还是', '但是', '因为', '所以', '如果', '然后', '已经', '没有', '需要',
  '应该', '可能', '现在', '今天', '帮我', '一个', '就是', '不是', '知道',
]);

/** 去标点与空白后的 2-gram 集合 */
export function bigramsOf(text: string, skipNoise = false): Set<string> {
  const cleaned = text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  const set = new Set<string>();
  for (let i = 0; i + 1 < cleaned.length; i += 1) {
    const gram = cleaned.slice(i, i + 2);
    if (skipNoise && NOISE_BIGRAMS.has(gram)) continue;
    set.add(gram);
  }
  return set;
}

/** 取包含命中片段的一小段原文，前后各留一点上下文 */
function excerptOf(content: string, grams: Set<string>): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  let hitAt = -1;
  for (let i = 0; i + 1 < normalized.length; i += 1) {
    if (grams.has(normalized.slice(i, i + 2))) {
      hitAt = i;
      break;
    }
  }
  if (hitAt < 0) return clip(firstSentence(normalized), OPERATOR_SEARCH_ITEM_MAX_CHARS);
  const start = Math.max(0, hitAt - 20);
  const end = Math.min(normalized.length, hitAt + 40);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return clip(`${prefix}${normalized.slice(start, end)}${suffix}`, OPERATOR_SEARCH_ITEM_MAX_CHARS);
}

function assistantNamesOf(deps: ServiceDeps): Map<string, string> {
  return new Map(
    createAssistantRepository(deps.db)
      .list()
      .map((assistant) => [assistant.id, assistant.name] as const),
  );
}

/** FTS 召回：查询 ≥3 字时用 trigram 候选；表缺失或查询构造失败时返回空 */
function searchByFts(
  deps: ServiceDeps,
  options: OperatorSearchOptions,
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
function searchFtsRounds(
  deps: ServiceDeps,
  options: OperatorSearchOptions,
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
function searchByScan(
  deps: ServiceDeps,
  options: OperatorSearchOptions,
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

function scoreRows(
  rows: RawMessageRow[],
  queryGrams: Set<string>,
  assistantNames: Map<string, string>,
): Array<OperatorSnippet & { score: number }> {
  const scored: Array<OperatorSnippet & { score: number }> = [];
  for (const row of rows) {
    const contentGrams = bigramsOf(row.content, true);
    let overlap = 0;
    for (const gram of queryGrams) {
      if (contentGrams.has(gram)) overlap += 1;
    }
    if (overlap < OPERATOR_SEARCH_MIN_OVERLAP) continue;
    scored.push({
      assistantName: assistantNames.get(row.assistant_id) ?? '助手',
      conversationId: row.conversation_id,
      messageId: row.id,
      title: clip(row.title || '未命名会话', 18),
      at: row.created_at,
      content: excerptOf(row.content, queryGrams),
      score: overlap,
    });
  }
  return scored;
}

/** 检索相似片段；关闭、查询太短或无命中时返回空数组 */
export function searchOperatorSnippets(
  deps: ServiceDeps,
  options: OperatorSearchOptions,
): OperatorSnippet[] {
  try {
    const settings = options.settings ?? createSettingsService(deps).get();
    if (settings.selfMemoryEnabled === false) return [];
    const queryGrams = bigramsOf(options.query, true);
    if (queryGrams.size < OPERATOR_SEARCH_MIN_OVERLAP) return [];

    const now = options.now ?? new Date();
    const sinceIso = new Date(
      now.getTime() - OPERATOR_SEARCH_WINDOW_DAYS * DAY_MS,
    ).toISOString();
    const assistantNames = assistantNamesOf(deps);

    // 两路取并集：FTS 覆盖更早的消息，扫描覆盖 FTS 因标点/短查询漏掉的消息；
    // 只走一路会在 FTS 有局部命中时吞掉扫描结果，造成静默漏召回。
    const merged = new Map<string, OperatorSnippet & { score: number }>();
    for (const item of [
      ...scoreRows(searchFtsRounds(deps, options, sinceIso), queryGrams, assistantNames),
      ...scoreRows(searchByScan(deps, options, sinceIso), queryGrams, assistantNames),
    ]) {
      const existing = merged.get(item.messageId);
      if (!existing || item.score > existing.score) merged.set(item.messageId, item);
    }
    const scored = [...merged.values()];

    scored.sort((left, right) => right.score - left.score || right.at.localeCompare(left.at));
    const limit = Math.min(
      Math.max(options.limit ?? OPERATOR_SEARCH_MAX_ITEMS, 1),
      OPERATOR_SEARCH_MAX_ITEMS,
    );
    const seen = new Set<string>();
    const result: OperatorSnippet[] = [];
    for (const item of scored) {
      if (seen.has(item.conversationId)) continue;
      seen.add(item.conversationId);
      result.push(item);
      if (result.length >= limit) break;
    }
    return result;
  } catch (error) {
    console.warn(
      `[wbfm] 跨会话片段检索失败，本轮不注入：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return [];
  }
}

/** 渲染【你想起的片段】块；无命中时返回 null */
export function buildOperatorSearchBlock(
  deps: ServiceDeps,
  options: OperatorSearchOptions,
): string | null {
  const snippets = searchOperatorSnippets(deps, options);
  if (snippets.length === 0) return null;
  const now = options.now ?? new Date();
  const header = '【你想起的片段】以下是你翻到的旧对话，不必复述，只在需要时自然引用。';
  const lines = [header];
  let used = header.length;
  for (const snippet of snippets) {
    const time = relativeLabel(snippet.at, now);
    const line = `- ${snippet.assistantName} · 「${snippet.title}」${time ? ` · ${time}` : ''}：${snippet.content}`;
    if (used + line.length + 1 > OPERATOR_SEARCH_MAX_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.length > 1 ? lines.join('\n') : null;
}
