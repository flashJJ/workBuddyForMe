/**
 * v6.1 L5：演出生成的一次尝试（提示词 → LLM → 台词校验 → 模板渲染）。
 *
 * 不碰队列/剧情/用量：失败以 issues 返回，由 service 统一走 fallback 与记账。
 */

import type { ResolvedChatTarget } from '@wbfm/core/chat';
import type { PetScriptStoryMeta, Scene, ShowType } from '@wbfm/shared/schemas';
import { estimateTokens } from '../state';
import type { DailyTopics } from '../topics';
import { topicsContextForPrompt } from '../topics';
import {
  buildShowDraftPrompt,
  parseShowDraft,
  renderShowFromDraft,
  showCastFor,
  showDurationFor,
} from './show-draft';

export interface ShowAttemptInput {
  showType: ShowType;
  /** 已用 token（本场叠加） */
  tokensUsed: number;
  /** 本次是第几次调用，作为模板确定性种子 */
  calls: number;
  topics: DailyTopics | null;
  profileContext?: string;
  now: Date;
}

export interface ShowAttemptResult {
  scene: Scene | null;
  meta: PetScriptStoryMeta | null;
  /** 含本场估算的累计 token */
  tokens: number;
  issues: string[];
  /** 非空表示调用模型失败（provider 类错误） */
  providerError: string | null;
}

export async function attemptShow(
  input: ShowAttemptInput,
  complete: (target: ResolvedChatTarget, params: { system: string; user: string }) => Promise<string>,
  target: ResolvedChatTarget,
): Promise<ShowAttemptResult> {
  const { showType, tokensUsed, calls, topics, profileContext, now } = input;
  const cast = showCastFor(showType);
  const durationMs = showDurationFor(showType);
  const prompt = buildShowDraftPrompt({
    showType,
    cast,
    durationMs,
    todayContext: topicsContextForPrompt(topics),
    profileContext,
  });

  let raw = '';
  try {
    raw = await complete(target, prompt);
  } catch (error) {
    return {
      scene: null,
      meta: null,
      tokens: tokensUsed,
      issues: [],
      providerError: error instanceof Error ? error.message : '生成失败',
    };
  }

  const tokens = tokensUsed + estimateTokens(prompt.system, prompt.user, raw);
  const parsed = parseShowDraft(raw, showType);
  const rendered = parsed.draft
    ? renderShowFromDraft(parsed.draft, {
        showType,
        id: `gen.show.${showType}.${now.getTime().toString(36)}`,
        cast,
        durationMs,
        seed: calls,
      })
    : { scene: null, issues: [] as string[] };
  if (!parsed.draft || !rendered.scene) {
    return {
      scene: null,
      meta: null,
      tokens,
      issues: [...parsed.issues, ...rendered.issues],
      providerError: null,
    };
  }
  return {
    scene: rendered.scene,
    meta: { title: parsed.draft.title, theme: parsed.draft.theme, tags: [showType] },
    tokens,
    issues: [],
    providerError: null,
  };
}
