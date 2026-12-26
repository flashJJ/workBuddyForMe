'use client';

import * as React from 'react';
import type { SsePayloadMap } from '@wbfm/shared/api';
import { API } from '@/lib/api/endpoints';
import { ApiClientError, withManagedHeaders } from '@/lib/api/client';
import { SseReader } from '@/lib/api/sse-reader';
import { assertNever, narrowChatSseEvent } from '@/lib/api/sse-events';

export interface ChatStreamHandlers {
  onMeta?: (data: SsePayloadMap['meta']) => void;
  onDelta?: (data: SsePayloadMap['delta']) => void;
  onCitations?: (data: SsePayloadMap['citations']) => void;
  onMemories?: (data: SsePayloadMap['memories']) => void;
  /** v5.3：工作区笔记片段 */
  onWorkspaceMemories?: (data: SsePayloadMap['workspaceMemories']) => void;
  onTool?: (data: SsePayloadMap['tool']) => void;
  /** v0.6 M2：write/danger 工具执行前需用户授权（HITL 弹窗） */
  onToolConfirmationRequired?: (data: SsePayloadMap['tool_confirmation_required']) => void;
  /** v4.16：本地搜索未运行，询问是否一键启动后继续 */
  onSearchLocalStartRequired?: (data: SsePayloadMap['search_local_start_required']) => void;
  /** v4.18：自动切换备用模型与预算提示 */
  onModelSwitched?: (data: SsePayloadMap['model_switched']) => void;
  onBudgetWarning?: (data: SsePayloadMap['budget_warning']) => void;
  /** v1.0：语音朗读帧（base64 wav，按序）与语音状态 */
  onVoiceAudio?: (data: SsePayloadMap['voice_audio']) => void;
  onVoiceState?: (data: SsePayloadMap['voice_state']) => void;
  onDone?: (data: SsePayloadMap['done']) => void;
  onError?: (data: SsePayloadMap['error']) => void;
  onStreamingChange?: (streaming: boolean) => void;
}

export interface ChatStreamInput {
  assistantId: string;
  conversationId?: string;
  /** v7.40：仅新建会话（无 conversationId）时携带的项目归属 */
  projectId?: string | null;
  content: string;
  /** v0.3：本轮图片附件 ID（最多 4 张，需模型具备 vision 能力） */
  attachments?: string[];
  /** 重新生成：沿用上一条用户消息，不需要新内容之外的服务端改动 */
  regenerate?: boolean;
  /** v1.0：语音选项（tts=true 时服务端额外推 voice_audio 帧） */
  voice?: { tts: boolean };
}

/** SSE 对话流：fetch + ReadableStream 增量解析，支持客户端主动中断 */
export function useChatStream() {
  const controllerRef = React.useRef<AbortController | null>(null);
  const handlersRef = React.useRef<ChatStreamHandlers | null>(null);
  const [streaming, setStreaming] = React.useState(false);

  const stop = React.useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    // 立即失效：即使 fetch/reader 忽略 abort，已读出的旧 chunk 也不得再派发。
    controllerRef.current = null;
    setStreaming(false);
    const handlers = handlersRef.current;
    handlersRef.current = null;
    handlers?.onStreamingChange?.(false); // 回调可能同步 send 新流，之后不得再清 handlersRef。
    controller.abort();
  }, []);

  const send = React.useCallback(
    async (input: ChatStreamInput, handlers: ChatStreamHandlers): Promise<void> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      handlersRef.current = handlers;
      setStreaming(true);
      handlers.onStreamingChange?.(true);

      // 文本终态（done/error）与连接生命周期解耦：语音开启时服务端会在 done
      // 之后继续推 voice_audio 尾部帧，UI 生成态必须随 done 立即结束，不能陪绑
      // 数分钟的语音保活期；reader 仍继续排空音频帧直到服务端 final + 关流。
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        // 已被新流接管：旧流收尾不得重置新一轮的 streaming
        if (controllerRef.current !== controller) return;
        setStreaming(false);
        handlersRef.current = null;
        handlers.onStreamingChange?.(false); // 先解绑当前 handlers，允许回调同步启动新流。
      };
      /** 连接真正关闭时的资源清理（仅在未收到终态帧时补发一次流式结束通知） */
      const cleanup = () => {
        // 先 settle（内部依赖 controllerRef 仍指向自己），再释放 ref
        if (!settled) settle();
        if (controllerRef.current === controller) controllerRef.current = null;
      };

      try {
        const response = await fetch(
          API.chatStream,
          withManagedHeaders({
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(input),
            signal: controller.signal,
          }),
        );

        if (!response.ok || !response.body) {
          const payload = (await response.json().catch(() => null)) as
            | { error?: SsePayloadMap['error'] }
            | null;
          if (controllerRef.current !== controller || controller.signal.aborted) return;
          handlers.onError?.(
            payload?.error ?? { code: 'INTERNAL_ERROR', message: '流式连接失败' },
          );
          settle();
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const raw of parser.feed(decoder.decode(value, { stream: true }))) {
            // reset/stop/新流/卸载后，底层连接可能仍交付已读 chunk；逐事件拒绝旧代际。
            if (controllerRef.current !== controller || controller.signal.aborted) return;
            // wire 边界单次窄化：事件名不在对话流白名单（task/flow/未知帧）则忽略
            const event = narrowChatSseEvent(raw);
            if (!event) continue;
            // data 类型由 SsePayloadMap 判别联合推出；switch 必须穷尽（漏分支 tsc 红）
            switch (event.event) {
              case 'meta':
                handlers.onMeta?.(event.data);
                break;
              case 'delta':
                handlers.onDelta?.(event.data);
                break;
              case 'citations':
                handlers.onCitations?.(event.data);
                break;
              case 'memories':
                handlers.onMemories?.(event.data);
                break;
              case 'workspaceMemories':
                handlers.onWorkspaceMemories?.(event.data);
                break;
              case 'tool':
                handlers.onTool?.(event.data);
                break;
              case 'tool_confirmation_required':
                handlers.onToolConfirmationRequired?.(event.data);
                break;
              case 'search_local_start_required':
                handlers.onSearchLocalStartRequired?.(event.data);
                break;
              case 'model_switched':
                handlers.onModelSwitched?.(event.data);
                break;
              case 'budget_warning':
                handlers.onBudgetWarning?.(event.data);
                break;
              case 'voice_audio':
                handlers.onVoiceAudio?.(event.data);
                break;
              case 'voice_state':
                handlers.onVoiceState?.(event.data);
                break;
              case 'done':
                handlers.onDone?.(event.data);
                settle();
                break;
              case 'error':
                handlers.onError?.(event.data);
                settle();
                break;
              default:
                assertNever(event);
            }
          }
        }
      } catch (error) {
        // 主动 abort 时服务端会以 done(stopped) 收尾；已落终态后的中断也不报错；
        // 仅对真正的网络错误回调
        if (!controller.signal.aborted && !settled && controllerRef.current === controller) {
          handlers.onError?.(
            error instanceof ApiClientError
              ? { code: error.code, message: error.message }
              : { code: 'NETWORK_ERROR', message: '网络连接中断' },
          );
        }
      } finally {
        cleanup();
      }
    },
    [],
  );

  React.useEffect(() => () => {
    const controller = controllerRef.current;
    controllerRef.current = null;
    handlersRef.current = null;
    controller?.abort();
  }, []);

  return { send, stop, streaming };
}
