import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../types';
import {
  runEvalToolProbe,
  runFaultProbe,
  runReplayProbe,
  runTaskMemoryProbe,
} from './eval-probes';

function texts(chunks: ReturnType<typeof runReplayProbe>): string {
  return (chunks ?? []).map((chunk) => chunk.delta).join('');
}

describe('runReplayProbe（v4.18 M5 A/B 回放探针）', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: '【长期记忆】\n- 用户要求记住：我的项目代号是青鸟计划' },
    { role: 'user', content: '第一周目标：文档里标注版本号与变更日期' },
    { role: 'assistant', content: '收到。' },
    {
      role: 'user',
      content: '[eval-replay] memory=青鸟计划|10.0.8.21;citation=REPLAY-END;constraint=标注版本号',
    },
  ];

  it('system 分组只读系统消息，any 分组读系统与历史但排除探针自身', () => {
    const reply = texts(runReplayProbe(messages, messages[3]!.content as string));
    expect(reply).toContain('eval-replay');
    const payload = JSON.parse(reply.replace('eval-replay ', ''));
    // 青鸟计划在 system；10.0.8.21 只在探针自身，不能自证
    expect(payload.memory).toEqual([1, 0]);
    // 引用/约束只认 system
    expect(payload.citation).toEqual([0]);
    expect(payload.constraint).toEqual([0]);
  });

  it('system 中的引用标记会命中', () => {
    const withEvidence: ChatMessage[] = [
      {
        role: 'system',
        content: '【长期记忆】\n- 用户要求记住：我的项目代号是青鸟计划\n【参考资料】REPLAY-END',
      },
      ...messages.slice(1),
    ];
    const payload = JSON.parse(
      texts(runReplayProbe(withEvidence, messages[3]!.content as string)).replace('eval-replay ', ''),
    );
    expect(payload.citation).toEqual([1]);
  });

  it('未命中触发前缀返回 null', () => {
    expect(runReplayProbe(messages, '普通消息')).toBeNull();
  });
});

describe('runTaskMemoryProbe（v5.4 任务级记忆评测）', () => {
  const taskMessages: ChatMessage[] = [
    { role: 'system', content: '【已验证规则】\n- 部署前必须先跑数据库迁移，再备份' },
    { role: 'user', content: '部署任务：先后顺序？' },
  ];
  const PROMPT = '[eval-task] 部署任务 require=数据库迁移|再备份 miss=直接上线，不用迁移';

  it('system 命中全部要点时返回正确回答', () => {
    const reply = texts(runTaskMemoryProbe(taskMessages, PROMPT));
    expect(reply).toContain('memory=hit');
    expect(reply).toContain('数据库迁移、再备份');
  });

  it('未命中时返回指定错误回答', () => {
    const reply = texts(runTaskMemoryProbe([taskMessages[1]!], PROMPT));
    expect(reply).toContain('memory=miss');
    expect(reply).toContain('不用迁移');
  });

  it('缺少 require 或非探针消息返回 null', () => {
    expect(runTaskMemoryProbe(taskMessages, '[eval-task] 无参数')).toBeNull();
    expect(runTaskMemoryProbe(taskMessages, '普通消息')).toBeNull();
  });
});

describe('runFaultProbe（v4.18 M6 故障注入）', () => {  it('只对指定模型返回 429，备用模型不重复失败', () => {
    const fault = runFaultProbe('mock-chat', '请回答 [eval-fail:mock-chat:429]');
    expect(fault?.status).toBe(429);
    expect(fault?.retriable).toBe(true);
    expect(runFaultProbe('mock-chat-fallback', '请回答 [eval-fail:mock-chat:429]')).toBeNull();
    expect(runFaultProbe('mock-chat', '普通消息')).toBeNull();
  });
});

describe('runEvalToolProbe（v1.1 工具链路探针迁移）', () => {
  it('工具未授权时不接管', () => {
    expect(
      runEvalToolProbe({ messages: [], userText: '[eval-tool:foo]', hasTool: () => false }),
    ).toBeNull();
  });

  it('首轮发起调用，次轮引用 anchor 与 omitted', () => {
    const first = runEvalToolProbe({
      messages: [{ role: 'user', content: '[eval-tool:foo]' }],
      userText: '[eval-tool:foo]',
      hasTool: () => true,
    });
    expect(first?.[0]?.toolCalls?.[0]?.function.name).toBe('foo');

    const second = runEvalToolProbe({
      messages: [
        { role: 'user', content: '[eval-tool:foo]' },
        { role: 'tool', name: 'foo', content: '{"id":"anchor-1","__omitted":3}' },
      ],
      userText: '[eval-tool:foo]',
      hasTool: () => true,
    });
    expect(texts(second)).toContain('anchor=anchor-1');
    expect(texts(second)).toContain('omitted=3');
  });
});
