import type {
  ChatChunk,
  ChatMessage,
  ChatProvider,
  EmbedParams,
  EmbedResult,
} from './types';
import type { DiscoveredModel } from '@wbfm/shared/types';
import { sleep } from './http/backoff';
import { mockAgentProtocol } from './mock-agent-protocol';
import { mockMeetingConclusion } from './mock-meeting-conclusion';
import { mockMeetingMemoryCandidates } from './mock/mock-meeting-memory';
import { mockMeetingProtocol } from './mock-meeting-protocol';
import { createScenarioRuntime, type MockScenarioFile } from './mock-scenario';
import { runEvalToolProbe, runFaultProbe, runReplayProbe, runTaskMemoryProbe } from './mock/eval-probes';
import { extractToolResult, messageText } from './mock/message-utils';
import {
  EMBED_DIMENSION,
  LONG_ANSWER_TRIGGER,
  STREAM_CHUNK_DELAY_MS,
  TIME_TOOL_TRIGGER,
  countImages,
  embedText,
  extractReference,
  hasTool,
  splitChunks,
  toolCallChunk,
  truncate,
} from './mock/mock-provider-helpers';

/**
 * 进程内 mock 供应商（WBFM_MOCK_AI=1 时由 core 注入）：
 * chatStream 回显用户问题/参考资料，embed 用确定性伪语义向量驱动真实检索链路；
 * supportsTools=true：时间类提问且授权了 current_time 时，走一次完整工具循环。
 */
export function createMockProvider(options: { scenario?: MockScenarioFile } = {}): ChatProvider {
  const scenario = options.scenario ? createScenarioRuntime(options.scenario) : null;
  return {
    supportsTools: true,

    async testConnection(): Promise<void> {
      return undefined;
    },

    async listModels(): Promise<DiscoveredModel[]> {
      return [
        { id: 'mock-chat', contextLength: null },
        { id: 'mock-embed', contextLength: null },
      ];
    },

    async *chatStream(params): AsyncIterable<ChatChunk> {
      const system = params.messages.find((message) => message.role === 'system');
      const user = [...params.messages].reverse().find((message) => message.role === 'user');
      const userText = messageText(user?.content ?? '');
      const imageCount = countImages(user?.content ?? '');
      const reference = extractReference(messageText(system?.content ?? ''));

      // v4.18 M6：E2E 故障注入（只对指定模型生效，供自动切换验收）
      const injected = runFaultProbe(params.model, userText);
      if (injected) throw injected;

      // v4.11 P0：场景脚本（[scenario:名称]）优先于其它剧本，未命中时返回 false 继续
      if (scenario && (yield* scenario.reply(params, userText))) return;

      // v1.4 M5：多智能体角色协议（planner/reviewer/executor 决策器）确定性 JSON 回放
      const agentReply = mockAgentProtocol({ messages: params.messages });
      if (agentReply) {
        if (agentReply.delayMs > 0) await sleep(agentReply.delayMs, params.signal);
        yield {
          delta: agentReply.content,
          usage: { promptTokens: 30, completionTokens: 20, totalTokens: 50 },
        };
        return;
      }

      // v2.6 M3：会议结论结构化 JSON 回放（结论提示词命中时生效）
      const conclusionReply = mockMeetingConclusion(params.messages);
      if (conclusionReply) {
        yield {
          delta: conclusionReply.content,
          usage: { promptTokens: 40, completionTokens: 24, totalTokens: 64 },
        };
        return;
      }

      // v6.20：会后候选整理（须在会议发言协议前按独立 system 标记分流）
      const memoryReply = mockMeetingMemoryCandidates(params.messages);
      if (memoryReply) {
        yield {
          delta: memoryReply.content,
          usage: { promptTokens: 40, completionTokens: 24, totalTokens: 64 },
        };
        return;
      }

      // v1.9 M3：多助手会议接龙协议（[meeting-chain:…] 名单驱动，仅供 eval/e2e）
      const meetingReply = mockMeetingProtocol(params.messages);
      if (meetingReply) {
        yield {
          delta: meetingReply.content,
          usage: { promptTokens: 40, completionTokens: 24, totalTokens: 64 },
        };
        return;
      }

      // v0.3：mock 视觉——用户消息带图片时给出确定性「看图」回复，驱动 E2E 全链路
      if (imageCount > 0) {
        const reply = `（mock 视觉模型）已查看 ${imageCount} 张图片。${
          userText ? `你的问题是：${truncate(userText, 40)}。` : '你未附带文字说明。'
        }图片内容看起来是一张可识别的截图。`;
        yield { delta: reply };
        yield { delta: '', usage: { promptTokens: 120, completionTokens: 24, totalTokens: 144 } };
        return;
      }

      // v1.1 M5 / v4.18 M5：eval 探针（工具触发、A/B 回放标记回报）
      // v5.4：任务级记忆评测探针优先
      const taskProbe = runTaskMemoryProbe(params.messages, userText);
      if (taskProbe) {
        for (const chunk of taskProbe) yield chunk;
        return;
      }
      const evalProbe =
        runEvalToolProbe({
          messages: params.messages,
          userText,
          hasTool: (name) => hasTool(params, name),
        }) ?? runReplayProbe(params.messages, userText);
      if (evalProbe) {
        for (const chunk of evalProbe) yield chunk;
        return;
      }

      // 工具循环：首轮请求时间 → 发起 current_time 调用；工具结果回灌后 → 作答
      if (hasTool(params, 'current_time') && TIME_TOOL_TRIGGER.test(userText)) {
        const toolResult = extractToolResult(params.messages, 'current_time');
        if (!toolResult) {
          yield toolCallChunk({
            id: 'call-mock-time',
            type: 'function',
            function: { name: 'current_time', arguments: '{}' },
          });
          return;
        }
        yield { delta: `现在是 ${toolResult}。` };
        yield { delta: '', usage: { promptTokens: 20, completionTokens: 8, totalTokens: 28 } };
        return;
      }

      // v1.8 e2e 专用：[eval-persona] 回报本轮 system 是否由角色卡组装、身份口令/全局追加是否入模
      if (/\[eval-persona\]/.test(userText)) {
        const sysText = messageText(system?.content ?? '');
        const reply = `persona=${sysText.includes('【角色卡】') ? 'card' : 'raw'}|marker=${
          sysText.includes('E2E_PERSONA_MARKER_X9') ? 'hit' : 'miss'
        }|append=${sysText.includes('E2E_APPEND_MARKER_Y8') ? 'hit' : 'miss'}`;
        yield { delta: reply, usage: { promptTokens: 30, completionTokens: 8, totalTokens: 38 } };
        return;
      }

      const reply = reference
        ? `根据检索到的资料：${truncate(reference, 60)}。以上回答依据知识库中的相关内容给出。`
        : LONG_ANSWER_TRIGGER.test(userText)
          ? `好的，下面给出一段较长的回答。${'工作台规划分为三步：先整理资料，再配置助手，最后验证效果。'.repeat(10)}`
          : `你好，我是 mock 模型。收到你的消息：「${truncate(userText, 40)}」。`;

      const promptTokens = 5 + Math.floor(messageText(system?.content ?? '').length / 4);
      const chunks = splitChunks(reply);
      for (const [index, chunk] of chunks.entries()) {
        if (params.signal?.aborted) return;
        if (index > 0) await sleep(STREAM_CHUNK_DELAY_MS, params.signal);
        yield { delta: chunk };
      }
      yield {
        delta: '',
        usage: {
          promptTokens,
          completionTokens: chunks.length,
          totalTokens: promptTokens + chunks.length,
        },
      };
    },

    async embed(params: EmbedParams): Promise<EmbedResult> {
      return {
        vectors: params.input.map((text) => embedText(text)),
        dimension: EMBED_DIMENSION,
      };
    },
  };
}

export const MOCK_CHAT_MODEL = 'mock-chat';
export const MOCK_EMBED_MODEL = 'mock-embed';
export type { ChatMessage };
