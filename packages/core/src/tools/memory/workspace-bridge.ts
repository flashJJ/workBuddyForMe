import type { MemoryWorkspaceService } from '../../workspace/memory';
import type { MemoryWorkspaceToolBridge } from '../types';

/** v5.3 工具桥：把工作区服务绑定到当前助手，工具不直接访问数据库。 */
export function createMemoryWorkspaceBridge(
  workspace: MemoryWorkspaceService,
  assistantId: string,
): MemoryWorkspaceToolBridge {
  return {
    list: (prefix?: string) =>
      workspace
        .tree(assistantId)
        .filter((item) => (prefix ? item.path.startsWith(prefix) : true)),
    read: (path: string, offset = 0, limitBytes = 8192) => {
      const node = workspace.read(assistantId, path);
      if (!node) throw new Error(`工作区页面不存在：${path}`);
      const buffer = Buffer.from(node.content, 'utf8');
      const start = Math.max(0, Math.min(offset, buffer.length));
      const end = Math.min(buffer.length, start + Math.max(1, limitBytes));
      return {
        content: buffer.subarray(start, end).toString('utf8'),
        version: node.version,
        sizeBytes: buffer.length,
        truncated: end < buffer.length,
      };
    },
    search: (query: string, limit?: number) => workspace.search(assistantId, query, limit),
    write: (path: string, content: string, expectedVersion?: number) => {
      const node = workspace.write({
        assistantId,
        path,
        content,
        expectedVersion,
        actor: 'agent',
      });
      return { path: node.path, version: node.version };
    },
    append: (path: string, content: string) => {
      const node = workspace.append({ assistantId, path, content, actor: 'agent' });
      return { path: node.path, version: node.version };
    },
    link: (fromPath: string, toPath: string) => {
      workspace.link(assistantId, fromPath, toPath);
      return { ok: true };
    },
    history: (path: string, limit?: number) =>
      workspace.history(assistantId, path, limit).map((item) => ({
        version: item.version,
        actor: item.actor,
        createdAt: item.createdAt,
      })),
    delete: (path: string) => ({ ok: workspace.delete(assistantId, path, 'agent') }),
    restore: (path: string, version: number) => {
      const node = workspace.restore(assistantId, path, version, 'agent');
      return { path: node.path, version: node.version };
    },
    proposeChange: (input) => {
      const review =
        input.kind === 'constraint'
          ? workspace.requestConstraintChange({ assistantId, ...input })
          : workspace.requestPinnedChange({ assistantId, ...input });
      return { reviewId: review.id, expiresAt: review.expiresAt };
    },
  };
}
