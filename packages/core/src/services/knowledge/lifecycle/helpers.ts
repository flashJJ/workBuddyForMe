import type { DatabaseInstance } from '@wbfm/database';

/** v7.55：绑定引用生命周期共享读写助手（纯 db 操作，无业务依赖） */

export const SETTINGS_KEY = 'app-settings';
export const nowIso = (): string => new Date().toISOString();

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseJsonArray(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export function parseJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function readBindingList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

export function readAppSettings(db: DatabaseInstance): Record<string, unknown> | null {
  const row = db.prepare('SELECT value FROM settings_kv WHERE key = ?').get(SETTINGS_KEY) as
    | { value: string }
    | undefined;
  return row ? parseJsonRecord(row.value) : null;
}

export function writeAppSettings(db: DatabaseInstance, value: Record<string, unknown>): void {
  db.prepare(
    `INSERT INTO settings_kv(key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(SETTINGS_KEY, JSON.stringify(value), nowIso());
}

/** 助手列表列变更：返回发生变化的行（含前后值，供调用方做语义保护） */
export function rewriteAssistantList(
  db: DatabaseInstance,
  column: 'knowledge_base_ids' | 'skill_names' | 'enabled_tools',
  transform: (list: string[]) => string[],
): Array<{ id: string; before: string[]; after: string[] }> {
  const rows = db
    .prepare(`SELECT id, ${column} AS value FROM assistants`)
    .all() as Array<{ id: string; value: string }>;
  const changed: Array<{ id: string; before: string[]; after: string[] }> = [];
  const ts = nowIso();
  for (const row of rows) {
    const before = parseJsonArray(row.value);
    const after = transform(before);
    if (after.length === before.length && after.every((item, index) => item === before[index])) {
      continue;
    }
    db.prepare(`UPDATE assistants SET ${column} = ?, updated_at = ? WHERE id = ?`).run(
      JSON.stringify(after),
      ts,
      row.id,
    );
    changed.push({ id: row.id, before, after });
  }
  return changed;
}

/**
 * 空数组语义保护：助手知识库/技能列表被清空后，空数组在 v7.52/v7.53 中映射为 inherit（跟随全局）；
 * 若原本是显式选择，删除最后一项不应扩散到全局默认；写入显式 none 作用域保持收紧。
 */
export function markAssistantScopeNone(
  settings: Record<string, unknown>,
  assistantId: string,
  key: 'knowledge' | 'skills',
): boolean {
  const scopes = isRecord(settings.assistantCapabilityScopes)
    ? { ...(settings.assistantCapabilityScopes as Record<string, unknown>) }
    : {};
  const current = isRecord(scopes[assistantId]) ? (scopes[assistantId] as Record<string, unknown>) : {};
  if (current[key] === 'none') return false;
  scopes[assistantId] = { ...current, [key]: 'none' };
  settings.assistantCapabilityScopes = scopes;
  return true;
}

/** workflow_versions 图内节点 knowledgeBaseIds 过滤（返回变更版本数） */
export function rewriteWorkflowGraphs(
  db: DatabaseInstance,
  shouldRemove: (id: string) => boolean,
): number {
  const rows = db
    .prepare('SELECT id, graph_json FROM workflow_versions')
    .all() as Array<{ id: string; graph_json: string }>;
  let changed = 0;
  for (const row of rows) {
    const graph = parseJsonRecord(row.graph_json);
    if (!graph || !Array.isArray(graph.nodes)) continue;
    let graphChanged = false;
    const nodes = graph.nodes.map((node) => {
      if (!isRecord(node) || !isRecord(node.config)) return node;
      const ids = node.config.knowledgeBaseIds;
      if (!Array.isArray(ids)) return node;
      const next = ids.filter((id): id is string => typeof id === 'string' && !shouldRemove(id));
      if (next.length === ids.length) return node;
      graphChanged = true;
      return { ...node, config: { ...node.config, knowledgeBaseIds: next } };
    });
    if (!graphChanged) continue;
    db.prepare('UPDATE workflow_versions SET graph_json = ? WHERE id = ?').run(
      JSON.stringify({ ...graph, nodes }),
      row.id,
    );
    changed++;
  }
  return changed;
}

/** task_run_checkpoints 子任务单库引用清理（悬空时置 null，返回变更行数） */
export function rewriteCheckpointSubtasks(
  db: DatabaseInstance,
  shouldClear: (id: string) => boolean,
): number {
  const rows = db
    .prepare('SELECT id, subtask_json FROM task_run_checkpoints WHERE subtask_json IS NOT NULL')
    .all() as Array<{ id: string; subtask_json: string }>;
  let changed = 0;
  for (const row of rows) {
    const subtask = parseJsonRecord(row.subtask_json);
    if (!subtask || typeof subtask.knowledgeBaseId !== 'string') continue;
    if (!shouldClear(subtask.knowledgeBaseId)) continue;
    db.prepare('UPDATE task_run_checkpoints SET subtask_json = ? WHERE id = ?').run(
      JSON.stringify({ ...subtask, knowledgeBaseId: null }),
      row.id,
    );
    changed++;
  }
  return changed;
}

/** 过滤 mcp:<server>:* 工具名（保留内置/流程等非 MCP 工具名） */
export function filterMcpTools(
  values: readonly string[],
  shouldRemoveServer: (server: string) => boolean,
): string[] {
  return values.filter((name) => {
    if (!name.startsWith('mcp:')) return true;
    const server = name.split(':')[1] ?? '';
    return !server || !shouldRemoveServer(server);
  });
}
