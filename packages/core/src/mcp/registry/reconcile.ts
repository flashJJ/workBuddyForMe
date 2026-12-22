/** MCP 注册表对账 helper（从 mcp/registry.ts 外提，守 260 行预警） */
import type { McpServerRepository } from '@wbfm/database';
import { configSignature, createRegistryEntry, type RegistryEntry } from '../registry-entry';

export function reconcileRegistryEntries(params: {
  repo: McpServerRepository;
  entries: Map<string, RegistryEntry>;
  connect: (entry: RegistryEntry) => Promise<void>;
  disconnect: (entry: RegistryEntry) => Promise<void>;
}): void {
  const { repo, entries, connect, disconnect } = params;
    const servers = repo.list();
    const seen = new Set<string>();

    for (const server of servers) {
      seen.add(server.id);
      if (!server.enabled) {
        const existing = entries.get(server.id);
        if (existing) {
          void disconnect(existing);
          // 必须移除条目：configSignature 刻意忽略 enabled，
          // 留着旧条目会让「禁用→再启用」命中签名相同分支而永不重连
          entries.delete(server.id);
        }
        continue;
      }
      const existing = entries.get(server.id);
      if (existing && existing.config.name !== server.name) {
        // 命名空间变更：旧连接立即失效
        void disconnect(existing);
        entries.delete(server.id);
      }
      const entry = entries.get(server.id);
      if (entry && configSignature(entry.config) === configSignature(server)) continue;
      if (entry) {
        // 配置变化：重启进程（同样的连接去重护栏）
        entry.config = server;
        if (!entry.refreshing) {
          entry.refreshing = (async () => {
            await disconnect(entry);
            await connect(entry);
          })().finally(() => {
            entry.refreshing = null;
          });
        }
        continue;
      }
      const fresh = createRegistryEntry(server);
      entries.set(server.id, fresh);
      // 连接去重：进行中不重复发起
      if (!fresh.refreshing) {
        fresh.refreshing = connect(fresh).finally(() => {
          fresh.refreshing = null;
        });
      }
    }

    // 已删除的服务器
    for (const [id, entry] of entries) {
      if (!seen.has(id)) {
        void disconnect(entry);
        entries.delete(id);
      }
    }
}
