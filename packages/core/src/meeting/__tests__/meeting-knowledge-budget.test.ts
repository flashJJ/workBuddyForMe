import { describe, expect, it, vi } from 'vitest';
import type { ChatChunk, ChatParams, ToolCall } from '@wbfm/ai';
import type { MeetingKnowledgeContext, SpeakParams } from '../meeting-types';
import { createMeetingSpeaker } from '../meeting-speaker';
import { createMeetingHarness, waitTurnDone } from '../meeting-test-harness';

describe('meeting runner knowledge budget', () => {
  it('turn 内跨四位成员共享四次额度，turnId/revision 与引用正确落库', async () => {
    const harness = createMeetingHarness();
    const seen: Array<{ speaker: string; turn?: SpeakParams['turn']; remaining: number }> = [];
    const original = harness.deps.createSpeaker;
    let revision = 0;
    harness.deps.readMeetingKnowledge = (params) => {
      const context: MeetingKnowledgeContext = {
        grantVersion: 1,
        remainingCalls: params.remainingCalls,
        consumeCall: params.consumeCall,
        isCurrent: () => true,
        retrieve: async () => ({ output: '资料', refs: [], count: 1, truncated: false, outputBytes: 4 }),
      };
      return context;
    };
    harness.deps.createSpeaker = (target, memberId) => {
      const speaker = original(target, memberId);
      return {
        async speak(params) {
          seen.push({ speaker: memberId, turn: params.turn,
            remaining: params.knowledge?.remainingCalls() ?? -1 });
          const result = await speaker.speak(params);
          if (params.knowledge && params.knowledge.consumeCall()) {
            return { ...result, knowledgeRefs: [{ kind: 'knowledge', documentId: `d-${memberId}`,
              documentName: '资料', grantVersion: 1, turnId: params.turn?.id }] };
          }
          return result;
        },
      };
    };
    const meeting = harness.service.create({ topic: '预算', memberIds: ['a', 'b', 'c', 'd'],
      mode: 'all', modelId: null });
    await harness.service.submitTurn(meeting.id, '开始');
    await waitTurnDone(harness.service, meeting.id);
    revision = seen[0]?.turn?.revision ?? 0;
    expect(revision).toBeGreaterThan(0);
    expect(seen.map((row) => row.remaining)).toEqual([4, 3, 2, 1]);
    expect(seen.every((row) => row.turn?.id && row.turn.revision === revision)).toBe(true);
    const messages = harness.service.getDetail(meeting.id)!.messages.filter((m) => m.speakerKind === 'assistant');
    expect(messages).toHaveLength(4);
    expect(messages.map((m) => m.knowledgeRefs?.[0]?.documentId)).toEqual(['d-a', 'd-b', 'd-c', 'd-d']);

    await harness.service.submitTurn(meeting.id, '@阿策 下一轮');
    await waitTurnDone(harness.service, meeting.id);
    expect(seen.at(-1)?.remaining).toBe(4);
    expect(seen.at(-1)?.turn?.revision).toBeGreaterThan(revision);
    harness.cleanup();
  });

  it('第五位发言不再暴露知识工具或检索，普通回答和落库继续', async () => {
    const harness = createMeetingHarness();
    const requests: Array<{ first: boolean; tools: ChatParams['tools'] }> = [];
    const retrieve = vi.fn(async () => ({ output: '资料', refs: [], count: 1,
      truncated: false, outputBytes: 4 }));
    const call: ToolCall = { id: 'k1', type: 'function',
      function: { name: 'knowledge_search', arguments: '{"query":"制度"}' } };
    harness.deps.createSpeaker = (target) => createMeetingSpeaker(target);
    harness.deps.resolveTarget = () => ({
      provider: { supportsTools: true, async *chatStream(params: ChatParams): AsyncIterable<ChatChunk> {
        const first = !params.messages.some((message) => message.role === 'tool');
        requests.push({ first, tools: params.tools });
        const firstCount = requests.filter((request) => request.first).length;
        if (first && firstCount <= 4) {
          yield { delta: '', toolCalls: [call] };
          return;
        }
        if (!first) {
          const answerCount = requests.filter((request) => !request.first).length;
          const next = ['阿审', '阿研', '阿策'][(answerCount - 1) % 3];
          yield { delta: `继续\n{"next_speaker":"${next}"}` };
        } else yield { delta: '普通回答' };
      } },
      model: { id: 'mock', modelId: 'mock' },
    }) as never;
    harness.deps.readMeetingKnowledge = (params) => ({
      grantVersion: 1, remainingCalls: params.remainingCalls, consumeCall: params.consumeCall,
      isCurrent: () => true, retrieve,
    });
    const meeting = harness.service.create({ topic: '预算耗尽', memberIds: ['a', 'b', 'c'],
      mode: 'auto', modelId: null });
    harness.service.submitTurn(meeting.id, '@阿策 开始');
    await waitTurnDone(harness.service, meeting.id);

    expect(retrieve).toHaveBeenCalledTimes(4);
    const firstRequests = requests.filter((request) => request.first);
    expect(firstRequests).toHaveLength(5);
    expect(firstRequests.slice(0, 4).every((request) =>
      JSON.stringify(request.tools).includes('knowledge_search'))).toBe(true);
    expect(firstRequests[4]!.tools).toBeUndefined();
    expect(harness.service.getDetail(meeting.id)!.messages
      .filter((message) => message.speakerKind === 'assistant')).toHaveLength(5);
    harness.cleanup();
  });
});
