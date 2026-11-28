import { createSelfRepository } from '@wbfm/database';
import type { AppSettings, SelfMemory, SelfDesire, SelfStrategy } from '@wbfm/shared/types';
import {
  CONTEXT_QUOTA_SELF,
  SELF_BLOCK_MAX_TOKENS,
  SELF_NARRATIVE_PROMPT_MAX_CHARS,
} from '@wbfm/shared/constants';
import type { ServiceDeps } from '../services/base/deps';
import { createSettingsService } from '../services/settings/settings-service';
import { estimateTokens } from '../chat/context/context-budget';
import { resolveSelfKey } from './self-key';
import { buildTimeLines } from './temporal/self-time';

/**
 * v5.8「她的自我」提示词块：
 * - 位于全局追加之后、意图倾向之前；
 * - 关闭/暂停时返回 null，行为与 v5.7 完全一致；
 * - 超预算按「策略 → 心愿 → 记忆」顺序裁剪，档案与叙事永不删除。
 */

export const SELF_BLOCK_HEADER = [
  '【她的自我】以下是你自己的记忆与心事（第一人称，属于你，不是关于用户的事实）。',
  '不要主动复述，也不要用它替代用户告诉你的事；只在自然的时候流露。',
].join('\n');

const IDENTITY_LINE_MAX_CHARS = SELF_NARRATIVE_PROMPT_MAX_CHARS;
const MIN_SELF_BLOCK_BUDGET = 120;

export interface BuildSelfBlockParams {
  /** 缺省取当前 avatarModelId */
  selfKey?: string;
  /** 本轮模型上下文窗口（用于 5% 配额；缺省按硬上限） */
  contextWindow?: number;
  /** 已读取的 AppSettings；缺省内部读取 */
  settings?: AppSettings;
  /** v5.10：当前会话，用于计算「上次聊天」 */
  conversationId?: string;
}

/** 预算：min(320, 窗口 5%)，并保底 120 token，避免极小窗口把块挤成半句 */
export function resolveSelfBlockBudget(contextWindow?: number): number {
  if (!contextWindow || contextWindow <= 0) return SELF_BLOCK_MAX_TOKENS;
  return Math.max(
    MIN_SELF_BLOCK_BUDGET,
    Math.min(SELF_BLOCK_MAX_TOKENS, Math.floor(contextWindow * CONTEXT_QUOTA_SELF)),
  );
}

function clip(text: string, max: number): string {
  const value = text.trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function formatLine(label: string, items: string[]): string | null {
  const values = items.map((item) => item.trim()).filter(Boolean);
  return values.length > 0 ? `- ${label}：${values.join('；')}` : null;
}

interface SelfBlockParts {
  identity: string;
  memories: SelfMemory[];
  desires: SelfDesire[];
  strategies: SelfStrategy[];
}

function renderSelfBlock(
  parts: SelfBlockParts,
  limits: {
    memories: number;
    desires: number;
    strategies: number;
  },
  timeLines: string[] = [],
): string {
  const lines = [SELF_BLOCK_HEADER, ...timeLines, `- 你是谁：${parts.identity}`];
  const memoryLine = formatLine(
    '你最近记得',
    parts.memories.slice(0, limits.memories).map((item) => clip(item.content, 80)),
  );
  if (memoryLine) lines.push(memoryLine);
  const desireLine = formatLine(
    '你现在想做',
    parts.desires.slice(0, limits.desires).map((item) => clip(item.content, 60)),
  );
  if (desireLine) lines.push(desireLine);
  const strategyLine = formatLine(
    '你学会的做法',
    parts.strategies.slice(0, limits.strategies).map((item) => clip(item.statement, 60)),
  );
  if (strategyLine) lines.push(strategyLine);
  return lines.join('\n');
}

/**
 * 生成「她的自我」块；关闭、未建档、暂停/归档时返回 null。
 * 失败一律静默返回 null（不阻断对话装配）。
 */
export function buildSelfBlock(
  deps: ServiceDeps,
  params: BuildSelfBlockParams = {},
): string | null {
  try {
    const settings = params.settings ?? createSettingsService(deps).get();
    if (settings.selfMemoryEnabled === false) return null;

    const selfKey = params.selfKey ?? resolveSelfKey(deps);
    const repo = createSelfRepository(deps.db);
    const profile = repo.profile.find(selfKey);
    if (!profile || profile.status !== 'active') return null;

    const identitySource = profile.narrative.trim() || profile.origin?.trim() || '';
    const identity = identitySource
      ? `${profile.displayName}。${clip(identitySource, IDENTITY_LINE_MAX_CHARS)}`
      : `${profile.displayName}。`;

    const parts: SelfBlockParts = {
      identity,
      memories: repo.memories.listRecentActive(selfKey, 3),
      desires: repo.desires.list(selfKey, { status: 'open', limit: 2 }),
      strategies: repo.strategies.list(selfKey, { status: 'active', limit: 2 }),
    };
    const limits = {
      memories: parts.memories.length,
      desires: parts.desires.length,
      strategies: parts.strategies.length,
    };
    // v5.10：时间感只作为背景；生成失败不影响自我块
    const timeLines = buildTimeLines(deps, {
      selfKey,
      profile,
      conversationId: params.conversationId,
    });
    let block = renderSelfBlock(parts, limits, timeLines);
    const budget = resolveSelfBlockBudget(params.contextWindow);

    while (estimateTokens(block) > budget) {
      if (limits.strategies > 0) limits.strategies -= 1;
      else if (limits.desires > 1) limits.desires -= 1;
      else if (limits.memories > 1) limits.memories -= 1;
      else break;
      block = renderSelfBlock(parts, limits, timeLines);
    }
    return block;
  } catch (error) {
    console.warn(
      `[wbfm] 自我块生成失败，本轮不注入：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return null;
  }
}
