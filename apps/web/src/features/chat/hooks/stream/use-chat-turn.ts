'use client';

import * as React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { Message } from '@wbfm/shared/types';
import type { RecalledMemoryPayload } from '@wbfm/shared/api';
import type { useChatStream } from '@/lib/hooks/chat';
import type { ChatSessionVoice, PendingLocalSearchStart, PendingToolConfirmation } from '../../types/chat-session.types';
import type { useAgentTaskTurn } from '../use-agent-task-turn';
import type { useChatLiveGraph } from '../use-chat-live-graph';
import {
  buildStreamInput,
  buildTurnMessages,
  markStreamingAssistantStopped,
  pendingMessage,
} from '../use-chat-session-helpers';
import { createStreamHandlers } from './use-chat-stream-handlers';

export interface TurnTiming {
  startTiming: () => void;
  markFirstToken: () => void;
  queueDelta: (text: string) => void;
  flushPendingDelta: () => void;
  settleTiming: (ok?: boolean) => void;
  resetStream: () => void;
}

export interface UseChatTurnParams {
  assistantId: string;
  conversationId: string | null;
  /** v7.40：新会话归属项目（仅在 conversationId 缺省时生效） */
  projectId?: string | null;
  /** historyQuery.data ?? [] */
  historyMessages: Message[];
  live: Message[] | null;
  setLive: Dispatch<SetStateAction<Message[] | null>>;
  setRecalledMemories: Dispatch<SetStateAction<RecalledMemoryPayload[]>>;
  setPendingConfirmation: Dispatch<SetStateAction<PendingToolConfirmation | null>>;
  setPendingLocalSearch: Dispatch<SetStateAction<PendingLocalSearchStart | null>>;
  setBudgetWarning: Dispatch<SetStateAction<{ usedTokens: number; limitTokens: number; ratio: number } | null>>;
  onConversationCreated: (id: string) => void;
  queryClient: QueryClient;
  streamSend: ReturnType<typeof useChatStream>['send'];
  streamStop: () => void;
  streaming: boolean;
  voice?: ChatSessionVoice;
  taskTurn: ReturnType<typeof useAgentTaskTurn>;
  liveGraph: ReturnType<typeof useChatLiveGraph>;
  patchLastAssistant: (patch: Partial<Message>) => void;
  timing: TurnTiming;
}

/**
 * v4.13：普通流式回合的发送/重试/停止与计时编排。
 * 任务模式（useAgentTaskTurn）仍由会话 hook 直接委托。
 */
export function useChatTurn(params: UseChatTurnParams) {
  const {
    assistantId,
    conversationId,
    projectId,
    historyMessages,
    live,
    setLive,
    setRecalledMemories,
    setPendingConfirmation,
    setPendingLocalSearch,
    setBudgetWarning,
    onConversationCreated,
    queryClient,
    streamSend,
    streamStop,
    streaming,
    voice,
    taskTurn,
    liveGraph,
    patchLastAssistant,
    timing,
  } = params;
  const {
    startTiming,
    markFirstToken,
    queueDelta,
    flushPendingDelta,
    settleTiming,
    resetStream,
  } = timing;

  const runTurn = React.useCallback(
    (options: { content: string; regenerate: boolean; attachments?: string[]; forceFallback?: boolean }) => {
      const { content, regenerate, attachments = [], forceFallback = false } = options;
      startTiming();
      // v5.8：新一轮发送视为打断上一轮朗读。否则上一轮已入播放队列的音频
      // （长回答可达数分钟）会继续播完，本轮语音被顶到很久之后才出声。
      voice?.cancelPlayback?.();
      setRecalledMemories([]);
      setPendingConfirmation(null);
      setPendingLocalSearch(null);
      setBudgetWarning(null);
      const assistantMessage: Message = {
        ...pendingMessage('assistant', ''),
        status: 'streaming',
      };

      setLive((prev) =>
        buildTurnMessages(prev ?? historyMessages, assistantMessage, {
          content,
          regenerate,
          attachments,
        }),
      );

      const handlers = createStreamHandlers({
        conversationId,
        regenerate,
        liveGraph,
        patchLastAssistant,
        onConversationCreated,
        markFirstToken,
        queueDelta,
        flushPendingDelta,
        settleTiming,
        setLive,
        setRecalledMemories,
        setPendingConfirmation,
        setPendingLocalSearch,
        setBudgetWarning,
        voice,
        queryClient,
      });

      void streamSend(
        buildStreamInput({
          assistantId,
          conversationId,
          projectId,
          content,
          attachments,
          regenerate,
          forceFallback,
          ttsEnabled: voice?.ttsEnabled ?? false,
        }),
        handlers,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      assistantId,
      conversationId,
      projectId,
      historyMessages,
      onConversationCreated,
      queryClient,
      streamSend,
      voice,
      startTiming,
      markFirstToken,
      queueDelta,
      flushPendingDelta,
      settleTiming,
    ],
  );

  const send = React.useCallback(
    async (content: string, attachmentIds?: string[]) => {
      // v7.67 M3：对话“看看我屏幕/看一下桌面”先触发一次只读观察，摘要进短 TTL store 供本轮回答引用
      const trimmed = typeof content === 'string' ? content.trim() : '';
      if (trimmed && trimmed.length <= 40 &&
          /(看看|看一下|瞅瞅|瞧一瞧|看下).{0,6}(屏幕|我屏幕|桌面)/.test(trimmed)) {
        const bridge = typeof window === 'undefined' ? undefined : window.wbfm?.observation;
        if (bridge?.observeOnce) {
          try {
            await bridge.observeOnce(voice?.observationSettings);
          } catch {
            // 观察失败不阻断正常对话；未授权/无模型由服务端降级并在回复中体现
          }
        }
      }
      return runTurn({ content, regenerate: false, attachments: attachmentIds });
    },
    [runTurn, voice?.observationSettings],
  );

  const retryTurn = React.useCallback(
    (forceFallback: boolean) => {
      if (streaming) return;
      const source = live ?? historyMessages;
      const lastUser = [...source].reverse().find((m) => m.role === 'user');
      if (!lastUser || !conversationId) return;
      const lastAssistant = [...source].reverse().find((m) => m.role === 'assistant');
      // v1.4 任务模式：用户消息不落 messages 表（仅 live+agent_runs），普通 regenerate
      // 会报「没有可重新生成的用户消息」；挂着协作卡的失败回复直接重新发起协作
      if (lastAssistant && taskTurn.agentCards[lastAssistant.id]) {
        resetStream();
        void taskTurn.start(lastUser.content, { regenerate: true });
        return;
      }
      runTurn({ content: lastUser.content, regenerate: true, forceFallback });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runTurn, streaming, live, historyMessages, conversationId, taskTurn, resetStream],
  );

  const retry = React.useCallback(() => retryTurn(false), [retryTurn]);
  /** v4.18：错误态「换备用模型」——强制下一轮使用助手备用模型 */
  const retryWithFallback = React.useCallback(() => retryTurn(true), [retryTurn]);

  /** 主动停止：中断请求，并把本地仍在流式的助手消息标记为已停止 */
  const stop = React.useCallback(() => {
    liveGraph.stop();
    streamStop();
    taskTurn.stop();
    flushPendingDelta();
    settleTiming(false);
    voice?.cancelPlayback?.();
    setPendingConfirmation(null);
    setPendingLocalSearch(null);
    setLive((prev) => markStreamingAssistantStopped(prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamStop, taskTurn, voice, flushPendingDelta, settleTiming]);

  return { runTurn, send, retry, retryWithFallback, stop };
}
