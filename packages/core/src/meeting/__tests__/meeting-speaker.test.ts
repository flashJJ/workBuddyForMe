import { describe, expect, it, vi } from 'vitest';
import type { ChatChunk, ChatParams, ToolCall } from '@wbfm/ai';
import { createMeetingSpeaker } from '../meeting-speaker';
import type { SpeakParams } from '../meeting-types';

const call: ToolCall = {
  id: 'call1', type: 'function',
  function: { name: 'story_recall', arguments: JSON.stringify({ query: '发布', limit: 4 }) },
};

function target(options: {
  supportsTools?: boolean;
  replies?: Array<{ content?: string; calls?: ToolCall[]; throw?: Error }>;
} = {}) {
  const requests: ChatParams[] = [];
  const replies = options.replies ?? [
    { calls: [call] },
    { content: '根据上周决定，周五发布。' },
  ];
  const provider = {
    supportsTools: options.supportsTools ?? true,
    async *chatStream(params: ChatParams): AsyncIterable<ChatChunk> {
      requests.push(params);
      const reply = replies[Math.min(requests.length - 1, replies.length - 1)]!;
      if (reply.throw) throw reply.throw;
      if (reply.content) yield { delta: reply.content };
      if (reply.calls?.length) yield { delta: '', toolCalls: reply.calls, finishReason: 'tool_calls' };
    },
  };
  return {
    requests,
    resolved: { provider, model: { modelId: 'mock' } } as never,
  };
}

const params = (overrides: Partial<SpeakParams> = {}): SpeakParams => ({
  system: 'system', userContent: '上周决定是什么', ...overrides,
});

describe('meeting-speaker 单次故事工具循环', () => {
  it('未开启时保持 system+user、一次请求且不下发 tools', async () => {
    const t = target({ replies: [{ content: '普通回答' }] });
    const result = await createMeetingSpeaker(t.resolved).speak(params());
    expect(result.content).toBe('普通回答');
    expect(t.requests).toHaveLength(1);
    expect(t.requests[0]?.tools).toBeUndefined();
    expect(t.requests[0]?.messages).toHaveLength(2);
  });

  it('不支持 tools 时走普通流式回答', async () => {
    const t = target({ supportsTools: false, replies: [{ content: '普通回答' }] });
    const result = await createMeetingSpeaker(t.resolved).speak(params({
      storyRecall: { recall: vi.fn(), isCurrent: () => true },
    }));
    expect(result.content).toBe('普通回答');
    expect(t.requests[0]?.tools).toBeUndefined();
  });

  it('首轮前关闭开关时只请求一次且不下发 tools；上下文失效则不调用模型', async () => {
    const disabled = target({ replies: [{ content: '普通回答' }] });
    const recall = vi.fn();
    const result = await createMeetingSpeaker(disabled.resolved).speak(params({
      storyRecall: { recall, isCurrent: () => true, canRecall: () => false },
    }));
    expect(result.content).toBe('普通回答');
    expect(disabled.requests).toHaveLength(1);
    expect(disabled.requests[0]?.tools).toBeUndefined();
    expect(recall).not.toHaveBeenCalled();

    const stale = target();
    await expect(createMeetingSpeaker(stale.resolved).speak(params({
      storyRecall: { recall, isCurrent: () => false },
    }))).rejects.toThrow(/stale/);
    expect(stale.requests).toHaveLength(0);
  });

  it('只执行一次 story_recall，第二次请求回传 tool 资料并输出最终回答', async () => {
    const t = target();
    const recall = vi.fn(() => ({
      output: '[已确认周回顾] 周五发布', refs: [{ kind: 'review' as const, id: 'r1' }],
      count: 1, truncated: false,
    }));
    const phases: string[] = [];
    const result = await createMeetingSpeaker(t.resolved).speak(params({
      storyRecall: { recall, isCurrent: () => true }, onRecallPhase: (phase) => phases.push(phase),
    }));
    expect(result.content).toContain('周五发布');
    expect(result.storyRefs).toEqual([{ kind: 'review', id: 'r1' }]);
    expect(recall).toHaveBeenCalledOnce();
    expect(t.requests).toHaveLength(2);
    expect(t.requests[0]?.tools?.[0]?.function.name).toBe('story_recall');
    expect(t.requests[1]?.tools).toBeUndefined();
    expect(t.requests[1]?.messages.at(-1)).toMatchObject({
      role: 'tool', toolCallId: 'call1', name: 'story_recall',
    });
    expect(phases).toEqual(['searching', 'used']);
  });

  it('空结果和非法参数都不阻断第二次回答，且不保存来源', async () => {
    const diagnostics: Array<{ reason: string }> = [];
    for (const args of [JSON.stringify({}), JSON.stringify({ assistantId: 'b' })]) {
      const current = target({ replies: [
        { calls: [{ ...call, function: { ...call.function, arguments: args } }] },
        { content: '没有找到相关记录' },
      ] });
      const recall = vi.fn(() => ({ output: '', refs: [], count: 0, truncated: false }));
      const result = await createMeetingSpeaker(current.resolved).speak(params({
        storyRecall: { recall, isCurrent: () => true },
        onRecallDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      }));
      expect(result.content).toBe('没有找到相关记录');
      expect(result.storyRefs ?? []).toEqual([]);
      expect(current.requests).toHaveLength(2);
    }
    expect(diagnostics).toEqual([{ reason: 'invalid-args' }]);
  });

  it('伪造身份参数归类 invalid-args，诊断不包含原始参数', async () => {
    const t = target({ replies: [
      { calls: [{ ...call, function: { ...call.function, arguments: JSON.stringify({ assistantId: 'b' }) } }] },
      { content: '普通回答' },
    ] });
    const diagnostics: unknown[] = [];
    await createMeetingSpeaker(t.resolved).speak(params({
      storyRecall: { recall: vi.fn(), isCurrent: () => true },
      onRecallDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    }));
    expect(diagnostics).toEqual([{ reason: 'invalid-args' }]);
    expect(JSON.stringify(diagnostics)).not.toContain('assistantId');
  });

  it('多个工具或未知工具不执行，额外普通请求后结束', async () => {
    const other: ToolCall = { ...call, id: 'call2', function: { ...call.function, name: 'web_search' } };
    const t = target({ replies: [
      { calls: [call, other] },
      { content: '直接回答' },
    ] });
    const recall = vi.fn();
    const result = await createMeetingSpeaker(t.resolved).speak(params({ storyRecall: { recall, isCurrent: () => true } }));
    expect(result.content).toBe('直接回答');
    expect(recall).not.toHaveBeenCalled();
    expect(t.requests).toHaveLength(2);
  });
});
