import {
  createAssistantRepository,
  createConversationRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import {
  OPERATOR_OVERVIEW_ITEM_MAX_CHARS,
  OPERATOR_OVERVIEW_MAX_CHARS,
  OPERATOR_OVERVIEW_MAX_ITEMS,
  OPERATOR_OVERVIEW_WINDOW_DAYS,
} from '@wbfm/shared/constants';
import type { AppSettings } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { clip, firstSentence, relativeLabel } from './operator-shared';

/**
 * v5.12 操作者近况：她站在操作者这一层，能看到所有助手的最近会话。
 *
 * 只做概况：助手名 + 会话标题 + 相对时间 + 摘要（或最近一条用户消息）。
 * 不读整段对话，不调用模型；任何异常返回空快照，不阻断对话装配。
 */

export interface OperatorOverviewOptions {
  /** 当前会话：从近况里排除，避免重复当前上下文 */
  conversationId?: string;
  now?: Date;
  limit?: number;
  /** 已读取的设置；缺省内部读取 */
  settings?: AppSettings;
}

export interface OperatorOverviewItem {
  assistantId: string;
  assistantName: string;
  conversationId: string;
  title: string;
  at: string;
  detail: string;
}

export interface OperatorSnapshot {
  items: OperatorOverviewItem[];
  /** 渲染后的提示词块；无内容时为 null */
  overview: string | null;
}

const HOUR_MS = 60 * 60 * 1000;

/** 最近一条用户消息（没有摘要时的兜底） */
function latestUserMessage(db: DatabaseInstance, conversationId: string): string | null {
  const row = db
    .prepare(
      `SELECT content FROM messages
        WHERE conversation_id = ? AND role = 'user' AND content <> ''
        ORDER BY created_at DESC LIMIT 1`,
    )
    .get(conversationId) as { content: string } | undefined;
  const content = row?.content?.trim();
  return content ? clip(firstSentence(content), OPERATOR_OVERVIEW_ITEM_MAX_CHARS) : null;
}

/** 采集跨助手最近会话；关闭或无内容时 items 为空 */
export function buildOperatorSnapshot(
  deps: ServiceDeps,
  options: OperatorOverviewOptions = {},
): OperatorSnapshot {
  try {
    const settings = options.settings ?? createSettingsService(deps).get();
    if (settings.selfMemoryEnabled === false) return { items: [], overview: null };

    const now = options.now ?? new Date();
    const limit = Math.min(
      Math.max(options.limit ?? OPERATOR_OVERVIEW_MAX_ITEMS, 1),
      OPERATOR_OVERVIEW_MAX_ITEMS,
    );
    const sinceMs = now.getTime() - OPERATOR_OVERVIEW_WINDOW_DAYS * 24 * HOUR_MS;
    const assistantNames = new Map(
      createAssistantRepository(deps.db)
        .list()
        .map((assistant) => [assistant.id, assistant.name] as const),
    );
    const conversations = createConversationRepository(deps.db).list(undefined, limit + 1);
    const items: OperatorOverviewItem[] = [];

    for (const conversation of conversations) {
      if (conversation.id === options.conversationId) continue;
      const at = conversation.lastMessageAt;
      if (!at || Date.parse(at) < sinceMs) continue;
      const detail =
        (conversation.summary?.trim()
          ? clip(firstSentence(conversation.summary), OPERATOR_OVERVIEW_ITEM_MAX_CHARS)
          : latestUserMessage(deps.db, conversation.id)) ?? '';
      if (!detail) continue;
      items.push({
        assistantId: conversation.assistantId,
        assistantName: assistantNames.get(conversation.assistantId) ?? '助手',
        conversationId: conversation.id,
        title: clip(conversation.title || '未命名会话', 18),
        at,
        detail,
      });
      if (items.length >= limit) break;
    }

    return { items, overview: renderOverview(items, now) };
  } catch (error) {
    console.warn(
      `[wbfm] 操作者近况生成失败，本轮不注入：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return { items: [], overview: null };
  }
}

function renderOverview(items: OperatorOverviewItem[], now: Date): string | null {
  if (items.length === 0) return null;
  const header = '【操作者的近况】以下是你了解到的全局动态，不必复述，只在自然时用。';
  const lines = [header];
  let used = header.length;
  for (const item of items) {
    const time = relativeLabel(item.at, now);
    const line = `- ${item.assistantName} · 「${item.title}」${time ? ` · ${time}` : ''}：${item.detail}`;
    if (used + line.length + 1 > OPERATOR_OVERVIEW_MAX_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.length > 1 ? lines.join('\n') : null;
}

/** 生成【操作者的近况】块；关闭、无其他会话或全部无内容时返回 null */
export function buildOperatorOverview(
  deps: ServiceDeps,
  options: OperatorOverviewOptions = {},
): string | null {
  return buildOperatorSnapshot(deps, options).overview;
}
