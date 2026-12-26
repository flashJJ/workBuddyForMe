import { describe, expect, it, vi } from 'vitest';
import type { ChatChunk, ChatParams, ToolCall } from '@wbfm/ai';
import { createMeetingSpeaker } from '../meeting-speaker';
import { meetingTools } from '../turn/speaker-tools';
import type { MeetingKnowledgeContext, SpeakParams } from '../meeting-types';

function makeTarget(replies: Array<{ content?: string; calls?: ToolCall[] }>) {
  const requests: ChatParams[] = [];
  const provider = {
    supportsTools: true,
    async *chatStream(params: ChatParams): AsyncIterable<ChatChunk> {
      requests.push(params);
      const reply = replies[Math.min(requests.length - 1, replies.length - 1)]!;
      if (reply.content) yield { delta: reply.content };
      if (reply.calls?.length) yield { delta: '', toolCalls: reply.calls };
    },
  };
  return { requests, resolved: { provider, model: { modelId: 'mock' } } as never };
}

const call: ToolCall = {
  id: 'k1', type: 'function',
  function: { name: 'knowledge_search', arguments: JSON.stringify({ query: '报销制度', topK: 2 }) },
};
const ref = { kind: 'knowledge' as const, documentId: 'd1', documentName: '报销.pdf',
  pageNo: 1, grantVersion: 3, turnId: 'turn1' };

function knowledge(overrides: Partial<MeetingKnowledgeContext> = {}): MeetingKnowledgeContext {
  return {
    grantVersion: 3,
    remainingCalls: () => 1,
    consumeCall: () => true,
    isCurrent: () => true,
    retrieve: vi.fn(async () => ({ output: '[资料] 差旅报销', refs: [ref], count: 1,
      truncated: false, outputBytes: 120 })),
    ...overrides,
  };
}

function params(k: MeetingKnowledgeContext, extra: Partial<SpeakParams> = {}): SpeakParams {
  return { system: 's', userContent: '报销标准', knowledge: k,
    turn: { id: 'turn1', revision: 4 }, ...extra };
}

describe('meeting knowledge speaker', () => {
  it('一次检索后第二次模型回答并返回最小引用，工具 schema 不含身份字段', async () => {
    const t = makeTarget([{ calls: [call] }, { content: '按制度第三条' }]);
    const k = knowledge();
    const result = await createMeetingSpeaker(t.resolved).speak(params(k));
    expect(result.content).toBe('按制度第三条');
    expect(result.knowledgeRefs).toEqual([ref]);
    expect(k.retrieve).toHaveBeenCalledWith({ query: '报销制度', topK: 2, callId: 'k1' }, undefined);
    expect(t.requests).toHaveLength(2);
    const schema = JSON.stringify(t.requests[0]!.tools);
    expect(schema).not.toContain('knowledgeBaseId');
    expect(schema).not.toContain('meetingId');
  });

  it('模型伪造 knowledgeBaseId/meetingId 时不执行检索，回落普通第二次请求', async () => {
    const forged = { ...call, function: { ...call.function,
      arguments: JSON.stringify({ query: 'x', knowledgeBaseId: 'other', meetingId: 'm2' }) } };
    const t = makeTarget([{ calls: [forged] }, { content: '无法使用该参数' }]);
    const k = knowledge();
    const result = await createMeetingSpeaker(t.resolved).speak(params(k));
    expect(k.retrieve).not.toHaveBeenCalled();
    expect(result.content).toBe('无法使用该参数');
    expect(t.requests).toHaveLength(2);
  });

  it('预算耗尽不暴露工具；若模型仍伪造旧调用则拒绝且不检索', async () => {
    const t = makeTarget([{ content: '按现有信息' }]);
    const k = knowledge({ remainingCalls: () => 0, consumeCall: () => false });
    await createMeetingSpeaker(t.resolved).speak(params(k));
    expect(k.retrieve).not.toHaveBeenCalled();
    expect(t.requests).toHaveLength(1);
    expect(t.requests[0]?.tools).toBeUndefined();

    const raced = knowledge({ remainingCalls: () => 1, consumeCall: () => false });
    const forced = makeTarget([{ calls: [call] }, { content: '按现有信息' }]);
    await createMeetingSpeaker(forced.resolved).speak(params(raced));
    expect(k.retrieve).not.toHaveBeenCalled();
    expect(forced.requests).toHaveLength(2);
  });

  it('检索失败不 abort 外层 signal，仍进行第二次普通回答', async () => {
    const controller = new AbortController();
    const t = makeTarget([{ calls: [call] }, { content: '普通回答' }]);
    const k = knowledge({ retrieve: vi.fn(async () => { throw new Error('embedding down'); }) });
    const result = await createMeetingSpeaker(t.resolved).speak(params(k, { signal: controller.signal }));
    expect(controller.signal.aborted).toBe(false);
    expect(result.content).toBe('普通回答');
    expect(t.requests).toHaveLength(2);
  });

  it('撤权后丢弃检索结果且不进行第二次模型请求', async () => {
    const t = makeTarget([{ calls: [call] }, { content: '不应生成' }]);
    let current = true;
    const k = knowledge({ isCurrent: () => current, retrieve: vi.fn(async () => {
      current = false;
      return { output: 'secret', refs: [ref], count: 1, truncated: false, outputBytes: 6 };
    }) });
    await expect(createMeetingSpeaker(t.resolved).speak(params(k))).rejects.toThrow(/stale/);
    expect(t.requests).toHaveLength(1);
  });

  it('未知或多次工具只进行一次无工具普通回答，不执行第二个调用', async () => {
    const unknown = { ...call, function: { ...call.function, name: 'shell_exec' } };
    for (const calls of [[unknown], [call, { ...call, id: 'k2' }]] as ToolCall[][]) {
      const t = makeTarget([{ calls }, { content: '只能根据转录回答' }]);
      const k = knowledge();
      const result = await createMeetingSpeaker(t.resolved).speak(params(k));
      expect(result.content).toBe('只能根据转录回答');
      expect(t.requests).toHaveLength(2);
      expect(t.requests[1]?.tools).toBeUndefined();
      expect(k.retrieve).not.toHaveBeenCalled();
    }
  });

  it('初始 policy deny 时保留故事工具但不暴露知识工具，也不调用模型检索', async () => {
    const t = makeTarget([{ content: '普通回答' }]);
    const k = knowledge({ isAllowed: () => false });
    const story = { isCurrent: () => true, canRecall: () => true,
      recall: () => ({ output: '', refs: [], count: 0, truncated: false }) };
    const result = await createMeetingSpeaker(t.resolved).speak(params(k, { storyRecall: story }));
    expect(result.content).toBe('普通回答');
    const names = (t.requests[0]?.tools as Array<{ function: { name: string } }>).map((tool) => tool.function.name);
    expect(names).toEqual(['story_recall']);
    expect(k.retrieve).not.toHaveBeenCalled();
  });

  it('检索后 policy deny 丢弃资料引用并回落第二次普通回答，不中断会议链', async () => {
    const t = makeTarget([{ calls: [call] }, { content: '根据转录回答' }]);
    let allowed = true;
    const k = knowledge({ isAllowed: () => allowed, retrieve: vi.fn(async () => {
      allowed = false;
      return { output: 'secret', refs: [ref], count: 1, truncated: false, outputBytes: 6 };
    }) });
    const result = await createMeetingSpeaker(t.resolved).speak(params(k));
    expect(result.content).toBe('根据转录回答');
    expect(result.knowledgeRefs).toBeUndefined();
    expect(t.requests).toHaveLength(2);
    expect(t.requests[1]?.messages.at(-1)?.content).toContain('已停用');
  });

  it('阶段事件后、第二次模型请求前 turn 失效则不发送', async () => {
    const t = makeTarget([{ calls: [call] }, { content: '不应发送' }]);
    let current = true;
    const k = knowledge({ isCurrent: () => current });
    await expect(createMeetingSpeaker(t.resolved).speak(params(k, {
      onKnowledgePhase: () => { current = false; },
    }))).rejects.toThrow(/stale/);
    expect(t.requests).toHaveLength(1);
    expect(t.requests[0]?.messages).toHaveLength(2);
  });

  it('v7.36-22 会议工具 golden：仅 story_recall / knowledge_search（无桌面写与助手白名单）', () => {
    const names = (p: SpeakParams) => meetingTools(p).map((tool) => tool.function.name);
    const story = { isCurrent: () => true, canRecall: () => true,
      recall: () => ({ output: '', refs: [], count: 0, truncated: false }) };
    expect(names(params(knowledge()))).toEqual(['knowledge_search']);
    expect(names(params(knowledge({ remainingCalls: () => 0 })))).toEqual([]);
    expect(names(params(knowledge({ isAllowed: () => false })))).toEqual([]);
    expect(names(params(knowledge({ isAllowed: () => false }), { storyRecall: story }))).toEqual(['story_recall']);
    const both = names(params(knowledge(), { storyRecall: story }));
    expect(both).toEqual(['story_recall', 'knowledge_search']);
    expect(both).not.toContain('mouse_click');
    expect(both).not.toContain('current_time');
  });
});
