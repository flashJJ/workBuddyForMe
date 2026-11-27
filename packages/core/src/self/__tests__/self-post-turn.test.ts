import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import type { ResolvedChatTarget } from '../../chat/context/model-resolver';
import { ensureSelfProfile } from '../self-profile';
import {
  resetSelfExtractThrottle,
  runPostTurnSelfMemory,
  shouldCallSelfExtractor,
} from '../extract/self-post-turn';

const KEY = 'vrm:builtin:xuetuan';
const MESSAGES = [
  { id: 'm1', role: 'user' as const, content: '今天好累' },
  { id: 'm2', role: 'assistant' as const, content: '那我陪你坐会儿。' },
];

function makeTarget(output: string | (() => string) | Error): ResolvedChatTarget {
  return {
    provider: {
      chatStream: () => {
        async function* generate() {
          if (output instanceof Error) throw output;
          yield { delta: typeof output === 'function' ? output() : output };
        }
        return generate();
      },
    },
    model: { modelId: 'mock-model', capabilities: [] },
  } as unknown as ResolvedChatTarget;
}

const EMPTY = JSON.stringify({ memories: [], desires: [] });

describe('v5.8 回合后自我抽取', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    resetSelfExtractThrottle();
  });

  function run(target: ResolvedChatTarget) {
    return runPostTurnSelfMemory(deps, {
      target,
      conversationId: 'c1',
      sourceMessageId: 'm2',
      messages: MESSAGES,
    });
  }

  it('开关关闭时不建档、不调用模型', async () => {
    createSettingsService(deps).update({ selfMemoryEnabled: false });
    ensureSelfProfile(deps, { selfKey: KEY });
    const spy = vi.fn();
    const target = makeTarget(EMPTY);
    target.provider.chatStream = spy as never;
    expect(await run(target)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('未建档时不调用模型', async () => {
    const spy = vi.fn();
    const target = makeTarget(EMPTY);
    target.provider.chatStream = spy as never;
    expect(await run(target)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('抽取成功：写入自传体记忆与心愿，并标记来源消息', async () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const result = await run(
      makeTarget(
        JSON.stringify({
          memories: [{ kind: 'experience', content: '我陪他坐了一会儿。', importance: 0.7 }],
          desires: [{ kind: 'care', content: '我想问问他今天怎么了。' }],
        }),
      ),
    );
    expect(result?.inserted).toBe(1);
    expect(result?.desires).toBe(1);
    const memories = repo.memories.list(KEY);
    expect(memories[0]!.sourceConversationId).toBe('c1');
    expect(memories[0]!.sourceMessageId).toBe('m2');
  });

  it('模型失败静默返回 null，并写 extract_failed 审计', async () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const result = await run(makeTarget(new Error('upstream 500')));
    expect(result).toBeNull();
    const actions = repo.events.list(KEY, 20).map((item) => item.action);
    expect(actions).toContain('memory.extract_failed');
  });

  it('连续三次空结果后暂停调用，窗口内不再发请求', async () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const spy = vi.fn(() => EMPTY);
    const target = makeTarget(spy);
    expect(await run(target)).toBeNull();
    expect(await run(target)).toBeNull();
    expect(await run(target)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(3);
    expect(shouldCallSelfExtractor('c1')).toBe(false);
    expect(await run(target)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('档案暂停时不调用模型', async () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    repo.profile.update(KEY, { status: 'paused' });
    const spy = vi.fn(() => EMPTY);
    expect(await run(makeTarget(spy))).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
