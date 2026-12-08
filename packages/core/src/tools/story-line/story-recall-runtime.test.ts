import { describe, expect, it } from 'vitest';
import type { Assistant } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { createToolRuntime } from '../tool-runtime';

function assistant(memoryEnabled: boolean, id = 'asst-story') {
  return { id, enabledTools: [], knowledgeBaseIds: [], memoryEnabled } as unknown as Assistant;
}

describe('story_recall 运行时注入', () => {
  it('记忆开启时注入只读工具并绑定可信助手；关闭时不下发', async () => {
    const runtime = createToolRuntime({} as ServiceDeps);
    const enabled = assistant(true);
    const map = runtime.buildTools(enabled, true);
    expect(map.get('story_recall')?.permission).toBe('read');
    const ctx = runtime.createContext(enabled);
    expect(ctx.assistantId).toBe('asst-story');
    const result = await map.get('story_recall')!.run({ assistantId: 'other' }, ctx);
    expect(result.ok).toBe(false);
    expect(result.summary).toContain('参数');

    const disabled = runtime.buildTools(assistant(false), true);
    expect(disabled.has('story_recall')).toBe(false);
  });

  it('模型不支持工具时不返回故事工具声明', () => {
    const runtime = createToolRuntime({} as ServiceDeps);
    expect(runtime.buildTools(assistant(true), false).size).toBe(0);
  });
});
