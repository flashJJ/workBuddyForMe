import {
  createAssistantRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import {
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
 * v5.12 按需细看：按当前用户消息，在最近 90 天的跨会话消息里找相似片段。
 *
 * 中文没有空格，整句 LIKE 命中率很低；这里用 2-gram 重合度做轻量相似度，
 * 取重合度最高的 2–3 条，每个会话最多一条。纯本地计算，不调用模型。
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
  title: string;
  at: string;
  content: string;
}

interface RawMessageRow {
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
    const rows = deps.db
      .prepare(
        `SELECT m.conversation_id, c.assistant_id, c.title, m.content, m.created_at
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
          WHERE m.role IN ('user', 'assistant')
            AND m.created_at >= ?
            AND m.conversation_id <> ?
            AND length(m.content) BETWEEN 4 AND 2000
          ORDER BY m.created_at DESC
          LIMIT ?`,
      )
      .all(sinceIso, options.conversationId ?? '', OPERATOR_SEARCH_SCAN_LIMIT) as RawMessageRow[];

    const assistantNames = new Map(
      createAssistantRepository(deps.db)
        .list()
        .map((assistant) => [assistant.id, assistant.name] as const),
    );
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
        title: clip(row.title || '未命名会话', 18),
        at: row.created_at,
        content: excerptOf(row.content, queryGrams),
        score: overlap,
      });
    }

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
