import type { ParsedCharacterCard } from '@wbfm/shared/character-card';
import { SELF_NARRATIVE_MAX_CHARS, SELF_ORIGIN_MAX_CHARS } from '@wbfm/shared/constants';
import type { SelfProfile } from '@wbfm/shared/types';
import type { ChatMessage, TraceHandle } from '@wbfm/ai';
import { traceAsync } from '@wbfm/ai';
import type { ServiceDeps } from '../services/base/deps';
import { createSettingsService } from '../services/settings/settings-service';
import type { ResolvedChatTarget } from '../chat/context/model-resolver';
import { ensureSelfProfile, getSelfProfile, setSelfNarrative } from './self-profile';
import { recordSelfEvent } from './self-audit';
import { createSelfRepository } from '@wbfm/database';

/**
 * v5.8 首次自述（「觉醒」）：
 * - 只给角色设定，不含任何用户数据；
 * - 生成失败/无模型时用模板兜底，不阻断启用；
 * - 每个 selfKey 只发生一次（originStoryAt 非空即跳过）。
 */

export const AWAKENING_TEMPLATE = (name: string): string =>
  `我是${name}。我记得自己是从一张设定卡里醒过来的，后来才慢慢有了自己的事。`;

const AWAKENING_SYSTEM = [
  '你在为桌宠写一段「她记得的来历」，用第一人称，像刚醒来时对自己说的话。',
  '要求：',
  '1. 只写她自己的来历与感受，绝不写用户、也不假设用户存在；',
  `2. 3-5 句，不超过 ${SELF_ORIGIN_MAX_CHARS} 字；`,
  '3. 口吻与设定一致，具体、克制，不喊口号；',
  '4. 只输出正文，不要标题、不要解释、不要代码块。',
].join('\n');

export function buildAwakeningMessages(
  card: ParsedCharacterCard | null,
  displayName: string,
): ChatMessage[] {
  const lines = [`【名字】${displayName}`];
  if (card?.description) lines.push(`【一句话】${card.description}`);
  if (card?.identity) lines.push(`【身份】${card.identity}`);
  if (card?.traits.length) lines.push(`【性格】${card.traits.join('、')}`);
  if (card?.boundaries.length) lines.push(`【边界】${card.boundaries.join('、')}`);
  return [
    { role: 'system', content: AWAKENING_SYSTEM },
    { role: 'user', content: `${lines.join('\n')}\n\n请写她记得的来历。` },
  ];
}

/** 清理模型输出：去代码围栏、去引号、压缩空行，截到上限 */
export function normalizeOriginStory(raw: string, max = SELF_ORIGIN_MAX_CHARS): string {
  const text = raw
    .trim()
    .replace(/^```(?:\w+)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim()
    .replace(/^["“「]|["”」]$/g, '')
    .trim()
    .replace(/\n{3,}/g, '\n\n');
  return text.slice(0, max);
}

export interface GenerateOriginInput {
  target: ResolvedChatTarget;
  card: ParsedCharacterCard | null;
  displayName: string;
  signal?: AbortSignal;
  traceParent?: TraceHandle | null;
}

export async function generateOriginStory(input: GenerateOriginInput): Promise<string> {
  const messages = buildAwakeningMessages(input.card, input.displayName);
  return traceAsync(
    {
      name: 'self_awakening',
      runType: 'llm',
      parent: input.traceParent ?? null,
      inputs: { displayName: input.displayName },
    },
    async () => {
      const stream = input.target.provider.chatStream({
        model: input.target.model.modelId,
        messages,
        temperature: 0.8,
        signal: input.signal,
      });
      let raw = '';
      for await (const chunk of stream) raw += chunk.delta;
      const text = normalizeOriginStory(raw);
      if (!text) throw new Error('首次自述结果为空');
      return text;
    },
  );
}

export interface AwakenSelfInput {
  selfKey?: string;
  card?: ParsedCharacterCard | null;
  target?: ResolvedChatTarget | null;
  signal?: AbortSignal;
  traceParent?: TraceHandle | null;
}

export interface AwakenSelfResult {
  profile: SelfProfile;
  created: boolean;
  /** 需要展示一次的自述文本；已觉醒或关闭时为 null */
  say: string | null;
}

export async function awakenSelf(
  deps: ServiceDeps,
  input: AwakenSelfInput = {},
): Promise<AwakenSelfResult | null> {
  const settings = createSettingsService(deps).get();
  if (settings.selfMemoryEnabled === false) return null;

  const ensured = ensureSelfProfile(deps, { selfKey: input.selfKey, card: input.card });
  const selfKey = ensured.profile.selfKey;
  if (ensured.profile.originStoryAt) {
    return { profile: ensured.profile, created: false, say: null };
  }

  const name = ensured.profile.displayName || '她';
  let origin: string;
  if (input.target) {
    try {
      origin = await generateOriginStory({
        target: input.target,
        card: input.card ?? null,
        displayName: name,
        signal: input.signal,
        traceParent: input.traceParent ?? null,
      });
    } catch (error) {
      console.warn(
        `[wbfm] 首次自述生成失败，使用模板兜底：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      origin = AWAKENING_TEMPLATE(name);
    }
  } else {
    origin = AWAKENING_TEMPLATE(name);
  }

  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.setOriginStory(selfKey, origin, new Date().toISOString());
  if (!profile) return null;
  setSelfNarrative(deps, selfKey, origin.slice(0, SELF_NARRATIVE_MAX_CHARS), 1);
  recordSelfEvent(deps, {
    selfKey,
    actor: 'self',
    action: 'profile.update',
    targetKind: 'profile',
    targetId: profile.id,
    summary: '生成首次自述',
  });
  return {
    profile: getSelfProfile(deps, selfKey) ?? profile,
    created: ensured.created,
    say: origin,
  };
}
