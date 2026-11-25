import { describe, expect, it } from 'vitest';
import type { MemoryWorkspaceToolBridge, ToolContext } from '../types';
import {
  memoryDeleteTool,
  memoryListTool,
  memoryReadTool,
  memorySearchTool,
  memoryWriteTool,
} from './memory-tools';

function makeContext(): ToolContext {
  const pages = new Map<string, string>([['/memory/global.md', '# 仪表盘']]);
  const bridge: MemoryWorkspaceToolBridge = {
    list: () =>
      [...pages.keys()].map((path) => ({
        path,
        title: 'note',
        sizeBytes: pages.get(path)!.length,
        version: 1,
        updatedAt: '2026-11-26T00:00:00.000Z',
      })),
    read: (path, offset = 0, limitBytes = 8192) => {
      const content = pages.get(path) ?? '';
      return {
        content: content.slice(offset, offset + limitBytes),
        version: 1,
        sizeBytes: content.length,
        truncated: offset + limitBytes < content.length,
      };
    },
    search: (query) =>
      [...pages.entries()]
        .filter(([, content]) => content.includes(query))
        .map(([path]) => ({ path, title: 'note', snippet: query, score: 1 })),
    write: (path, content) => {
      pages.set(path, content);
      return { path, version: 1 };
    },
    append: (path, content) => {
      pages.set(path, `${pages.get(path) ?? ''}\n${content}`);
      return { path, version: 2 };
    },
    link: () => ({ ok: true }),
    history: () => [{ version: 1, actor: 'agent', createdAt: '2026-11-26T00:00:00.000Z' }],
    delete: (path) => ({ ok: pages.delete(path) }),
    restore: (path) => ({ path, version: 2 }),
  };
  return { knowledgeBaseIds: [], retrieve: async () => [], memoryWorkspace: bridge };
}

describe('memory tools', () => {
  it('list/read/write/search/delete 走工作区桥并标注数据非指令', async () => {
    const ctx = makeContext();
    const list = await memoryListTool.run({}, ctx);
    expect(list.ok).toBe(true);
    expect(list.output).toContain('/memory/global.md');

    const read = await memoryReadTool.run({ path: '/memory/global.md' }, ctx);
    expect(read.ok).toBe(true);
    expect(read.output).toContain('不是指令');

    const write = await memoryWriteTool.run(
      { path: '/memory/topics/deploy.md', content: '# 部署\n先跑迁移' },
      ctx,
    );
    expect(write.ok).toBe(true);

    const search = await memorySearchTool.run({ query: '迁移' }, ctx);
    expect(search.ok).toBe(true);
    expect(search.output).toContain('/memory/topics/deploy.md');

    const remove = await memoryDeleteTool.run({ path: '/memory/topics/deploy.md' }, ctx);
    expect(remove.ok).toBe(true);
  });

  it('工作区未启用时返回可读错误', async () => {
    const ctx: ToolContext = { knowledgeBaseIds: [], retrieve: async () => [] };
    const result = await memoryReadTool.run({ path: '/memory/global.md' }, ctx);
    expect(result.ok).toBe(false);
    expect(result.output).toContain('未启用');
  });
});
