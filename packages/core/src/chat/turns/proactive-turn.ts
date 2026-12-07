import { HISTORY_MESSAGE_SAFETY_CAP } from '@wbfm/shared/constants';
import { type TokenUsage } from '@wbfm/shared/api';
import { startRun, type ChatMessage, type TraceHandle } from '@wbfm/ai';
import { createCharacterCardRepository, createMemoryRepository } from '@wbfm/database';
import { createSettingsService, resolveGlobalAppendPrompt } from '../../services/settings/settings-service';
import type { ServiceDeps } from '../../services/base/deps';
import { createAssistantsService } from '../../services/assistant/assistant-service';
import { createConversationService } from '../../services/assistant/conversation-service';
import { resolveChatTarget } from '../context/model-resolver';
import { buildSystemPrompt } from '../context/prompt';
import { buildRelationshipMemoryBlock } from '../../memory/turn-memory';
import { buildSelfBlock } from '../../self/self-prompt';
import { buildOperatorOverview } from '../../self/operator';
import { runProviderTurn } from '../tools/tool-runner';
import { normalizeFailure } from '../orchestrator/orchestrator-helpers';
import type { OrchestratorEvent } from '../base/types';

/** 主动轮入参：助手必填，会话可选（无会话时不带历史，仅问候开场） */
export interface StreamProactiveInput {
  assistantId: string;
  conversationId?: string;
  signal?: AbortSignal;
  /** v5.8：心愿驱动时的「此刻你想做」提示；缺省走原主动搭话指令 */
  initiativePrompt?: string;
}

/** 主动轮携带的最近历史条数：够承接话题即可，轻量优先 */
export const PROACTIVE_HISTORY_MESSAGES = 8;

/**
 * 主动搭话触发指令（以 user 角色下发，模型直接产出要说出口的话）。
 * 约束短、自然、不解释动机；情绪标签由助手表情开关经系统提示词控制。
 */
export const PROACTIVE_TRIGGER_PROMPT = [
  '【主动搭话指令】',
  '用户已经有一段时间没有发消息了。现在请你主动开口，发起一次轻松自然的搭话：',
  '- 只说 1-2 句话，不超过 60 个字；',
  '- 可以结合上面的对话内容追问一句、分享一个相关的有趣冷知识，或给一句简短的问候；',
  '- 不要罗列选项，不要解释你为什么说话，不要出现“空闲”“主动”“很久没理我”之类的字眼；',
  '- 直接输出要说出口的话本身。',
].join('\n');

/** 主动轮不落库的临时消息 id 前缀（前端据此与真实消息区分） */
export const PROACTIVE_MESSAGE_PREFIX = 'proactive-';

/**
 * 模型零文本返回时的主动轮兜底（主动轮不挂工具，不能复用工具轮限文案）。
 * 用一句中性短问候保住「角色开口了」的体验，长度同样遵守触发指令的短约束。
 */
export const PROACTIVE_EMPTY_FALLBACK = '嗨，今天有什么我可以帮你的吗？';

export function createProactiveMessageId(): string {
  return `${PROACTIVE_MESSAGE_PREFIX}${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/** v5.8：主动发起被配额/静默/冷却挡住时的空轮；前端不会产生气泡 */
export async function* emptyProactiveStream(): AsyncGenerator<OrchestratorEvent> {
  yield { event: 'done', data: { content: '', usage: null } };
}

/**
 * F8 主动说话的轻量轮次（skip-history）：
 * - 不创建/写入任何消息（用户消息与助手回复均不落库）、不跑 RAG/记忆/技能/工具/压缩；
 * - 仅读取最近少量历史承接话题，直接流式产出一句短搭话；
 * - 事件协议与 streamChat 一致，meta 带 proactive:true 供前端以临时气泡+语音呈现。
 */
export function createProactiveTurn(deps: ServiceDeps) {
  const assistants = createAssistantsService(deps);
  const conversations = createConversationService(deps);

  return async function* streamProactiveTurn(
    input: StreamProactiveInput,
  ): AsyncGenerator<OrchestratorEvent> {
    const assistant = assistants.get(input.assistantId);

    let target;
    try {
      let conversationModelId: string | null = null;
      if (input.conversationId) {
        try {
          conversationModelId = conversations.get(input.conversationId).modelId;
        } catch {
          // 会话已删除：按助手/系统默认继续，后续历史读取同样降级
        }
      }
      target = resolveChatTarget(deps, assistant, conversationModelId);
    } catch (error) {
      yield { event: 'error', data: normalizeFailure(error) };
      return;
    }

    const messageId = createProactiveMessageId();
    const conversationId = input.conversationId ?? '';
    yield {
      event: 'meta',
      data: { messageId, conversationId, proactive: true },
    };

    // 只读最近历史（纯文本承接话题；图片/附件不进主动轮，保持轻量与无依赖）
    const history: ChatMessage[] = [];
    if (input.conversationId) {
      try {
        const recent = conversations
          .recentMessagesAfter(input.conversationId, 0, HISTORY_MESSAGE_SAFETY_CAP)
          .slice(-PROACTIVE_HISTORY_MESSAGES);
        for (const m of recent) {
          if (m.content.trim()) history.push({ role: m.role, content: m.content });
        }
      } catch {
        // 会话不存在/已删除：退化为无历史开场，不阻断主动轮
      }
    }

    // v1.8：主动轮与正常回合共用同一身份卡（悬挂引用静默回落默认卡）
    const card = assistant.cardId
      ? createCharacterCardRepository(deps.db).findById(assistant.cardId)?.parsed ?? null
      : null;
    const appSettings = createSettingsService(deps).get();
    // v5.12：她是独立角色——主动轮只由全局自我开关决定是否带自我块
    const selfBlock =
      appSettings.selfMemoryEnabled !== false
        ? buildSelfBlock(deps, {
            contextWindow: target.model.contextWindow ?? undefined,
            settings: appSettings,
          })
        : null;
    // v5.12：她的全局视野——跨助手最近会话概况
    const operatorBlock =
      appSettings.selfMemoryEnabled !== false
        ? buildOperatorOverview(deps, {
            ...(input.conversationId ? { conversationId: input.conversationId } : {}),
            settings: appSettings,
          })
        : null;
    // v1.8 M3：全局追加与正常回合保持同一注入位置
    const globalAppendPrompt = resolveGlobalAppendPrompt(appSettings);
    // v2.0 M2：主动搭话软引用共同经历——助手记忆开关与关系等级开关同时开启才注入；
    // 不走嵌入（轻量心跳路径），直接按重要度/时间取最近 3 条 active 关系记忆。
    let relationshipMemoryBlock: string | null = null;
    if (assistant.memoryEnabled && appSettings.relationshipEnabled !== false) {
      try {
        const shared = createMemoryRepository(deps.db).list({
          kind: 'relationship',
          status: 'active',
          scope: { assistantId: assistant.id, conversationId: null },
          limit: 3,
        });
        relationshipMemoryBlock = buildRelationshipMemoryBlock(shared);
      } catch {
        relationshipMemoryBlock = null;
      }
    }
    const outgoing: ChatMessage[] = [
      {
        role: 'system',
        content: buildSystemPrompt(assistant, null, null, null, null, null, {
          card,
          globalAppendPrompt,
          selfBlock,
          operatorBlock,
          relationshipMemoryBlock,
        }),
      },
      ...history,
      {
        role: 'user',
        content: input.initiativePrompt
          ? `${PROACTIVE_TRIGGER_PROMPT}\n\n${input.initiativePrompt}`
          : PROACTIVE_TRIGGER_PROMPT,
      },
    ];

    const trace: TraceHandle | null = await startRun({
      name: 'chat-proactive',
      runType: 'chain',
      inputs: { assistantId: input.assistantId, conversationId },
      metadata: { app: 'workbuddy', proactive: true },
    });

    let full = '';
    let usage: TokenUsage | null = null;
    try {
      const turn = runProviderTurn({
        target,
        assistant,
        messages: outgoing,
        tools: [],
        signal: input.signal,
        traceParent: trace,
      });
      while (true) {
        const step = await turn.next();
        if (step.done) {
          usage = step.value.usage;
          break;
        }
        if (step.value.event === 'delta') full += step.value.data.content;
        yield step.value;
      }
      if (input.signal?.aborted) {
        yield { event: 'done', data: { content: full, usage } };
        return;
      }
      if (!full.trim()) {
        full = PROACTIVE_EMPTY_FALLBACK;
        yield { event: 'delta', data: { content: full } };
      }
      yield { event: 'done', data: { content: full, usage } };
    } catch (error) {
      await trace?.end(undefined, error);
      if (input.signal?.aborted) {
        yield { event: 'done', data: { content: full, usage } };
        return;
      }
      yield { event: 'error', data: normalizeFailure(error) };
      return;
    }
    await trace?.end({ content: full, usage, aborted: false });
  };
}
