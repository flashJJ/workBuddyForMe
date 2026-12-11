import type { ChatMessage, ToolCall } from '@wbfm/ai';
import type { ResolvedChatTarget } from '../chat/context/model-resolver';
import type { MeetingSpeaker, SpeakParams } from './meeting-types';
import { executeMeetingTool, meetingTools } from './turn/speaker-tools';

async function collectStream(
  target: ResolvedChatTarget,
  messages: ChatMessage[],
  params: SpeakParams,
  emit: boolean,
  allowTools = false,
): Promise<{ content: string; calls: ToolCall[] }> {
  let content = '';
  const calls: ToolCall[] = [];
  const tools = allowTools ? meetingTools(params) : [];
  const stream = target.provider.chatStream({
    model: target.model.modelId,
    messages,
    temperature: 0.7,
    ...(tools.length > 0 ? { tools } : {}),
    ...(params.signal ? { signal: params.signal } : {}),
  });
  for await (const chunk of stream) {
    if (params.signal?.aborted) throw new Error('aborted');
    if (chunk.delta) {
      content += chunk.delta;
      if (emit) params.onDelta?.(content);
    }
    if (chunk.toolCalls?.length) calls.push(...chunk.toolCalls);
  }
  return { content, calls };
}

function hasActiveContext(params: SpeakParams): boolean {
  if (params.turn?.isCurrent && !params.turn.isCurrent()) return false;
  if (params.storyRecall && !params.storyRecall.isCurrent()) return false;
  if (params.knowledge && !params.knowledge.isCurrent()) return false;
  return true;
}

/** 会议专用窄循环：每发言最多一次受支持工具、两次模型请求，不处理 HITL。 */
export function createMeetingSpeaker(target: ResolvedChatTarget): MeetingSpeaker {
  return {
    async speak(params: SpeakParams) {
      const messages: ChatMessage[] = [
        { role: 'system', content: params.system },
        { role: 'user', content: params.userContent },
      ];
      if (!hasActiveContext(params)) throw new Error('meeting context stale');
      const storyAvailable = params.storyRecall
        && (params.storyRecall.canRecall?.() ?? true);
      const knowledgeAvailable = params.knowledge && params.knowledge.remainingCalls() > 0
        && (params.knowledge.isAllowed?.() ?? true);
      if ((!storyAvailable && !knowledgeAvailable) || !target.provider.supportsTools) {
        const first = await collectStream(target, messages, params, true);
        return { content: first.content };
      }

      const first = await collectStream(target, messages, params, false, true);
      if (first.calls.length === 0) {
        if (first.content) params.onDelta?.(first.content);
        return { content: first.content };
      }
      const call = first.calls[0]!;
      if (!hasActiveContext(params)) throw new Error('meeting context stale');
      const supported = first.calls.length === 1
        && (call.function.name === 'story_recall' || call.function.name === 'knowledge_search');
      if (!supported) {
        const fallback = await collectStream(target, messages, params, true);
        return { content: fallback.content, recallPhase: 'unavailable' };
      }

      const executed = await executeMeetingTool(call, params);
      if (!hasActiveContext(params)) throw new Error('meeting context stale');
      // policy 拒绝只停用知识增强：丢弃资料并回落普通回答，不能中断会议链。
      const result = executed.kind === 'knowledge' && params.knowledge?.isAllowed?.() === false
        ? { ...executed, output: '知识库检索已停用，请根据当前会议转录谨慎回答。',
            refs: undefined, knowledgeRefs: undefined, count: 0, phase: 'unavailable' as const }
        : executed;
      if (result.kind === 'story') params.onRecallPhase?.(result.phase);
      else params.onKnowledgePhase?.(result.phase);
      messages.push({ role: 'assistant', content: first.content || null, toolCalls: [call] });
      messages.push({ role: 'tool', toolCallId: call.id, name: call.function.name, content: result.output });
      const second = await collectStream(target, messages, params, true);
      return {
        content: second.content,
        ...(result.refs ? { storyRefs: result.refs } : {}),
        ...(result.knowledgeRefs ? { knowledgeRefs: result.knowledgeRefs } : {}),
        ...(result.kind === 'story' ? { recallPhase: result.phase } : {}),
      };
    },
  };
}
