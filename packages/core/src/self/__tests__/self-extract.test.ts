import { describe, expect, it, vi } from 'vitest';
import { SELF_DESIRE_MAX_PER_TURN, SELF_MEMORY_MAX_PER_TURN } from '@wbfm/shared/constants';
import type { ResolvedChatTarget } from '../../chat/context/model-resolver';
import type { SelfProfile } from '@wbfm/shared/types';
import {
  buildSelfExtractMessages,
  extractSelfTurn,
  parseSelfExtraction,
} from '../extract/self-extract';

const PROFILE = {
  displayName: '雪团',
  selfReference: '我',
  traits: ['慵懒', '嘴甜'],
  boundaries: ['不半夜吵人'],
} as SelfProfile;

const MESSAGES = [
  { id: 'm1', role: 'user' as const, content: '今天好累' },
  { id: 'm2', role: 'assistant' as const, content: '那我陪你坐会儿。' },
];

function makeTarget(output: string | Error): ResolvedChatTarget {
  return {
    provider: {
      chatStream: () => {
        async function* generate() {
          if (output instanceof Error) throw output;
          yield { delta: output };
        }
        return generate();
      },
    },
    model: { modelId: 'mock-model', capabilities: [] },
  } as unknown as ResolvedChatTarget;
}

describe('v5.8 自我抽取提示词与解析', () => {
  it('提示词包含五条红线与档案上下文', () => {
    const messages = buildSelfExtractMessages({
      profile: PROFILE,
      messages: MESSAGES,
      existingSubjects: ['promise:learn-guitar'],
    });
    const system = messages[0]!.content as string;
    expect(system).toContain('只写「我」的经历');
    expect(system).toContain('敏感属性');
    expect(system).toContain('宁缺勿滥');
    const user = messages[1]!.content as string;
    expect(user).toContain('【关于你】雪团');
    expect(user).toContain('【性格】慵懒、嘴甜');
    expect(user).toContain('【已记过的主体】promise:learn-guitar');
    expect(user).toContain('[m1] 用户：今天好累');
    expect(user).toContain('[m2] 她：那我陪你坐会儿。');
  });

  it('容忍代码围栏，单条非法丢弃，超出上限截断', () => {
    const memories = [
      {
        kind: 'experience',
        content: '我陪他把报错追到深夜。',
        importance: 0.8,
        subjectKey: 'experience:debug-night',
      },
      { kind: 'unknown', content: '非法类别' },
      { kind: 'feeling', content: '我有点骄傲。' },
      { kind: 'experience', content: '我学会了先看日志。' },
      ...Array.from({ length: SELF_MEMORY_MAX_PER_TURN }, (_, index) => ({
        kind: 'experience',
        content: `补充记忆 ${index}`,
      })),
    ];
    const desires = [
      { kind: 'curiosity', content: '我想知道他后来睡够没有。', intensity: 0.7 },
      { kind: 'want', content: '我想学着找缓存问题。' },
      ...Array.from({ length: SELF_DESIRE_MAX_PER_TURN }, (_, index) => ({
        kind: 'want',
        content: `补充心愿 ${index}`,
      })),
    ];
    const raw = ['```json', JSON.stringify({ memories, desires }), '```'].join('\n');
    const parsed = parseSelfExtraction(raw);
    expect(parsed.memories).toHaveLength(SELF_MEMORY_MAX_PER_TURN);
    expect(parsed.memories[0]).toMatchObject({
      kind: 'experience',
      subjectKey: 'experience:debug-night',
      importance: 0.8,
    });
    expect(parsed.desires).toHaveLength(SELF_DESIRE_MAX_PER_TURN);
    expect(parsed.desires[0]).toMatchObject({ kind: 'curiosity', intensity: 0.7 });
  });

  it('兼容模型直接输出数组，按 memories 处理', () => {
    const parsed = parseSelfExtraction('[{"kind":"feeling","content":"我今天很开心。"}]');
    expect(parsed.memories).toHaveLength(1);
    expect(parsed.desires).toHaveLength(0);
  });

  it('无法解析时抛错，空输出也抛错', async () => {
    expect(() => parseSelfExtraction('抱歉，我没有找到内容')).toThrow();
    await expect(
      extractSelfTurn({
        target: makeTarget('   '),
        profile: PROFILE,
        messages: MESSAGES,
        existingSubjects: [],
      }),
    ).rejects.toThrow('自我抽取结果为空');
  });

  it('模型调用成功后返回解析结果', async () => {
    const spy = vi.fn();
    const target = {
      provider: {
        chatStream: (params: unknown) => {
          spy(params);
          async function* generate() {
            yield {
              delta: JSON.stringify({
                memories: [{ kind: 'feeling', content: '我今天有点累，但很满足。' }],
                desires: [{ kind: 'care', content: '想问他今晚能不能早点睡。' }],
              }),
            };
          }
          return generate();
        },
      },
      model: { modelId: 'mock-model', capabilities: [] },
    } as unknown as ResolvedChatTarget;

    const result = await extractSelfTurn({
      target,
      profile: PROFILE,
      messages: MESSAGES,
      existingSubjects: [],
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.memories[0]!.content).toContain('很满足');
    expect(result.desires[0]!.kind).toBe('care');
  });
});
