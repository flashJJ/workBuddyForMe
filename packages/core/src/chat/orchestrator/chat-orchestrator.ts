import { MAX_TOOL_ROUNDS } from '@wbfm/shared/constants';
import { type TokenUsage } from '@wbfm/shared/api';
import { startRun, type TraceHandle, type ToolCall } from '@wbfm/ai';
import type { ServiceDeps } from '../../services/base/deps';
import { createAssistantsService } from '../../services/assistant/assistant-service';
import { createAttachmentService } from '../../services/assistant/attachment-service';
import { createConversationService } from '../../services/assistant/conversation-service';
import { resolveFallbackChatTargets } from '../context/model-resolver';
import { runAlwaysRetrieval } from '../turns/retrieve-turn';
import { runProviderTurnWithModelFallback, buildModelSwitchNotice, type ModelFallbackTurnResult } from '../tools/model-fallback';
import { runToolCallLoop } from '../tools/tool-call-loop';
import { createProactiveTurn } from '../turns/proactive-turn';
import { createEmotionGate } from '../turns/emotion-gate';
import { createTaskControlRouter } from '../../task-control';
import type { OrchestratorEvent, StreamChatInput } from '../base/types';
import { beginChatRunScope, createFetchDegradeTracker, normalizeFailure } from './orchestrator-helpers';
import { finalizeSuccessfulTurn } from './finalize';
import { finishWithSynthesis } from './round-synthesis';
import { createToolRuntime } from '../../tools/tool-runtime';
import { createMemoryService } from '../../memory/memory-service';
import { createEmotionService } from '../../emotion/index';
import { stripEmotionSignalBlock } from '@wbfm/shared/schemas';
import { prepareTurnContext, type PreparedTurnContext } from '../context/turn-context-assembly';
import { runIntentStage } from './intent-stage';
import { createBackgroundJobRegistry } from './background-jobs';
import { prepareChatTurn } from '../turns/chat-pre-turn';

export function createChatOrchestrator(deps: ServiceDeps) {
  const assistants = createAssistantsService(deps);
  const conversations = createConversationService(deps);
  const attachments = createAttachmentService(deps);
  const runtime = createToolRuntime(deps);
  const memory = createMemoryService(deps);
  const emotion = createEmotionService(deps);
  // done 之后异步执行的旁路任务（摘要/记忆）；不阻塞响应，但保留句柄供测试与优雅关闭等待
  const backgroundJobs = createBackgroundJobRegistry();
  // v7.37：任务控制意图路由单例（保持幂等缓存与取消待确认跨轮状态；无 taskRunner 时不拦截）
  const taskControl = deps.taskRunner ? createTaskControlRouter({ deps, taskRunner: deps.taskRunner }) : null;

  return {
    /** 等待全部在途的回合后台任务完成（测试/优雅关闭用；对话响应本身不等待） */
    waitForBackgroundJobs: backgroundJobs.wait,
    ...createEmotionGate(emotion),
    async *streamChat(input: StreamChatInput): AsyncGenerator<OrchestratorEvent> {
      const assistant = assistants.get(input.assistantId);
      const pre = yield* prepareChatTurn({
        deps, input, assistant, conversations, attachments, taskControl,
      });
      if (!pre) return;
      const { conversationId, userContent, projectContext, effectiveAssistant, assistantMessageId } = pre;
      let target = pre.target;

      // v4.8：意图识别与显式记忆意图（记住/忘掉）在检索与装配前完成
      const { intent, notices: intentNotices } = await runIntentStage({
        deps,
        assistant: effectiveAssistant,
        memory,
        conversationId,
        sourceMessageId: assistantMessageId,
        userContent,
        hasImages: (input.attachments?.length ?? 0) > 0,
        applyMemory: !input.regenerate,
        signal: input.signal,
      });

      // LangSmith 顶层 span：一次完整对话（含模型多轮 + 工具 + RAG）聚成一棵树
      const turnTrace: TraceHandle | null = await startRun({
        name: 'chat-turn',
        runType: 'chain',
        inputs: {
          assistantId: input.assistantId,
          conversationId,
          regenerate: Boolean(input.regenerate),
          content: userContent,
        },
        metadata: { app: 'workbuddy' },
      });
      let full = '';
      let usage: TokenUsage | null = null;
      let turnError: unknown = null;
      const runScope = beginChatRunScope(deps, conversationId, input.signal);

      try {
        const retrieval = yield* runAlwaysRetrieval({
          assistant: effectiveAssistant,
          userContent,
          retrieve: input.retrieve,
          signal: runScope.signal,
          traceParent: turnTrace,
          assistantMessageId: assistantMessageId,
          conversations,
        });
        if (retrieval.aborted || retrieval.failed) return;
        const retrieved = retrieval.retrieved;

        // 回合上下文装配：历史/图片、记忆召回与技能注入、工具声明/出站消息预算
        const prepared: PreparedTurnContext = yield* prepareTurnContext({
          deps,
          runtime,
          assistant: effectiveAssistant,
          projectContext,
          conversations, attachments, memory, emotion,
          conversationId, assistantMessageId: assistantMessageId, userContent, retrieved, intent,
          signal: runScope.signal, traceParent: turnTrace, target,
        });
        const { conversation, toolMap, toolDefs, outgoing, toolCtx, toolMessageBudgetTokens, trace, researchDepth, contextWindow, fastChitchat, capabilityView } = prepared;
        const fallbackTargets = input.forceFallback
          ? []
          : resolveFallbackChatTargets(deps, effectiveAssistant, target.model, conversationId);
        let citations = prepared.citations;
        const fetchDegrade = createFetchDegradeTracker();
        const emotionEnabled = prepared.emotionEnabled;
        let hitRoundLimit = false;        try {
          for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
            const turn = runProviderTurnWithModelFallback({
              target,
              fallbacks: fallbackTargets,
              assistant: effectiveAssistant,
              messages: outgoing,
              tools: toolDefs,
              signal: runScope.signal,
              traceParent: turnTrace,
              hasOutput: full.length > 0,
              onSwitch: (event) => deps.events?.recordChat(conversationId, 'model_switched', event),
              buildSwitchNotice: (event, from, to) =>
                buildModelSwitchNotice({
                  event,
                  from,
                  to,
                  conversationId,
                  messageId: assistantMessageId,
                }),
            });
            let outcome: ModelFallbackTurnResult;
            while (true) {
              const step = await turn.next();
              if (step.done) {
                outcome = step.value;
                break;
              }
              if (step.value.event === 'delta') full += step.value.data.content;
              yield step.value;
            }
            if (outcome.usage) usage = outcome.usage;
            target = outcome.target;
            const calls: ToolCall[] = outcome.toolCalls;
            if (calls.length === 0) break;
            if (round === MAX_TOOL_ROUNDS) {
              // 最后一轮仍要调工具：没有下一轮可回灌，改走不带工具的收尾轮成文
              hitRoundLimit = true;
              break;
            }
            outgoing.push({ role: 'assistant', content: outcome.content || null, toolCalls: calls });

            const loopOutcome = yield* runToolCallLoop({
              calls, toolMap, ...(capabilityView ? { capabilityView } : {}), toolCtx,
              deps,
              runtime,
              assistantId: assistant.id,
              taskScope: conversationId, desktopRun: { runGeneration: runScope.runGeneration, stopEpoch: runScope.stopEpoch },
              approvalContext: { conversationId, deepLink: `/chat?conversation=${conversationId}` },
              turnTrace,
              trace,
              outgoing,
              citations,
              toolMessageBudgetTokens,
              contextWindow,
              researchDepth,
              fetchFailures: fetchDegrade.failures,
              signal: runScope.signal,
              onAbort: () => {
                conversations.stopMessage(
                  assistantMessageId,
                  emotionEnabled ? stripEmotionSignalBlock(full) : full,
                  usage,
                );
                conversations.saveMessageToolTrace(assistantMessageId, trace);
              },
            });
            citations = loopOutcome.citations;
            fetchDegrade.record(loopOutcome.degradedFetchUrls, outgoing);
            if (loopOutcome.aborted) {
              const abortedContent = emotionEnabled ? stripEmotionSignalBlock(full) : full;
              yield { event: 'done', data: { content: abortedContent, usage } };
              return;
            }
          }
          const finished = yield* finishWithSynthesis({
            target, assistant: effectiveAssistant, outgoing, full, hitRoundLimit, signal: runScope.signal, traceParent: turnTrace,
          });
          full = finished.content;
          if (finished.usage) usage = finished.usage;
        } catch (error) {
          if (runScope.signal.aborted) {
            // 中止不记录情绪；但持久化前剥离可能已流出的半截尾块
            const abortedContent = emotionEnabled ? stripEmotionSignalBlock(full) : full;
            conversations.stopMessage(assistantMessageId, abortedContent, usage);
            conversations.saveMessageToolTrace(assistantMessageId, trace);
            yield { event: 'done', data: { content: abortedContent, usage } };
            return;
          }
          turnError = error;
          const failure = normalizeFailure(error);
          conversations.markMessageError(
            assistantMessageId,
            failure.code,
            failure.message,
            target.model.id,
          );
          conversations.saveMessageToolTrace(assistantMessageId, trace);
          yield { event: 'error', data: failure };
          return;
        }

        // v4.18：情绪解析、落库、done 与后台任务收口到独立 helper（保持主流程可读）
        const finalState = { full, usage };
        yield* finalizeSuccessfulTurn({
          deps, conversations, attachments, assistant: effectiveAssistant, conversation,
          target, toolDefs, memory, emotion, emotionEnabled,
          assistantMessageId: assistantMessageId, userContent,
          citations, intentNotices, trace, fastChitchat, signal: runScope.signal,
          state: finalState, schedule: backgroundJobs.schedule,
        });
        full = finalState.full;
        usage = finalState.usage;
      } finally {
        await turnTrace?.end(
          { content: full, usage, aborted: Boolean(runScope.signal.aborted) },
          turnError ?? undefined,
        );
        runScope.finish();
      }
    },

    /** F8 主动说话：轻量 skip-history 轮（不落库/无工具/RAG） */
    streamProactive: createProactiveTurn(deps),
  };
}

export type ChatOrchestrator = ReturnType<typeof createChatOrchestrator>;
