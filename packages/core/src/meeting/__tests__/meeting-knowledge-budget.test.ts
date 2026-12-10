import { describe, expect, it } from 'vitest';
import type { MeetingKnowledgeContext, SpeakParams } from '../meeting-types';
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
});
