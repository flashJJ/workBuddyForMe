import { createSettingsRepository, type DatabaseInstance } from '@wbfm/database';
import {
  isRecord,
  markAssistantScopeNone,
  nowIso,
  parseJsonArray,
  readAppSettings,
  readBindingList,
  rewriteAssistantList,
  rewriteCheckpointSubtasks,
  rewriteWorkflowGraphs,
  writeAppSettings,
} from './helpers';

/**
 * v7.55：知识库 / 助手删除的引用清理（单一实现；可在删除事务内调用）。
 * 技能 / MCP 删除清理见 capability-references.ts；历史悬空归一见 repair.ts。
 */

export interface KnowledgeReferenceCleanupCounts {
  assistants: number;
  projects: number;
  workflowVersions: number;
  checkpoints: number;
  meetingGrants: number;
  settings: boolean;
}

/** 知识库删除：同事务清理助手/项目/工作流节点/检查点/会议 grant/全局默认集合 */
export function purgeKnowledgeBaseReferences(
  db: DatabaseInstance,
  kbId: string,
): KnowledgeReferenceCleanupCounts {
  const assistantRows = rewriteAssistantList(db, 'knowledge_base_ids', (ids) =>
    ids.filter((id) => id !== kbId),
  );
  const projects = db
    .prepare('SELECT id, knowledge_base_ids FROM projects')
    .all() as Array<{ id: string; knowledge_base_ids: string }>;
  let projectCount = 0;
  const ts = nowIso();
  for (const row of projects) {
    const before = parseJsonArray(row.knowledge_base_ids);
    const after = before.filter((id) => id !== kbId);
    if (after.length === before.length) continue;
    db.prepare('UPDATE projects SET knowledge_base_ids = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(after),
      ts,
      row.id,
    );
    projectCount++;
  }
  const workflowVersions = rewriteWorkflowGraphs(db, (id) => id === kbId);
  const checkpoints = rewriteCheckpointSubtasks(db, (id) => id === kbId);
  const meetingGrants = db
    .prepare(
      `UPDATE meeting_capability_grants
       SET enabled = 0, knowledge_base_id = NULL, grant_version = grant_version + 1, updated_at = ?
       WHERE knowledge_base_id = ?`,
    )
    .run(ts, kbId).changes;

  let settingsChanged = false;
  const settings = readAppSettings(db);
  if (settings) {
    const defaults = readBindingList(settings.globalDefaultKnowledgeBaseIds);
    const filtered = defaults.filter((id) => id !== kbId);
    if (filtered.length !== defaults.length) {
      settings.globalDefaultKnowledgeBaseIds = filtered;
      settingsChanged = true;
    }
    for (const row of assistantRows) {
      if (row.before.length > 0 && row.after.length === 0) {
        if (markAssistantScopeNone(settings, row.id, 'knowledge')) settingsChanged = true;
      }
    }
    if (settingsChanged) writeAppSettings(db, settings);
  }
  return {
    assistants: assistantRows.length,
    projects: projectCount,
    workflowVersions,
    checkpoints,
    meetingGrants,
    settings: settingsChanged,
  };
}

/** 助手删除：清理项目默认助手、助手作用域记录、会话覆盖、工作区与工具授权 */
export function purgeAssistantReferences(
  db: DatabaseInstance,
  assistantId: string,
): { projects: number; settings: boolean } {
  const projects = db
    .prepare('UPDATE projects SET default_assistant_id = NULL, updated_at = ? WHERE default_assistant_id = ?')
    .run(nowIso(), assistantId).changes;
  let settingsChanged = false;
  const settings = readAppSettings(db);
  if (settings && isRecord(settings.assistantCapabilityScopes)) {
    const scopes = { ...(settings.assistantCapabilityScopes as Record<string, unknown>) };
    if (assistantId in scopes) {
      delete scopes[assistantId];
      settings.assistantCapabilityScopes = scopes;
      settingsChanged = true;
      writeAppSettings(db, settings);
    }
  }

  // 会话覆盖与虚拟工作区不在 FK 级联范围：删除助手前按会话/助手 id 显式清理
  const conversationIds = (
    db.prepare('SELECT id FROM conversations WHERE assistant_id = ?').all(assistantId) as Array<{
      id: string;
    }>
  ).map((row) => row.id);
  if (conversationIds.length > 0) {
    const repo = createSettingsRepository(db);
    for (const key of ['conversation-token-budgets', 'conversation-fallback-models'] as const) {
      const raw = repo.getJson<Record<string, unknown>>(key, {});
      let changed = false;
      for (const conversationId of conversationIds) {
        if (conversationId in raw) {
          delete raw[conversationId];
          changed = true;
        }
      }
      if (changed) repo.setJson(key, raw);
    }
  }
  const nodeIds = (
    db.prepare('SELECT id FROM memory_workspace_nodes WHERE assistant_id = ?').all(assistantId) as Array<{
      id: number;
    }>
  ).map((row) => row.id);
  if (nodeIds.length > 0) {
    const marks = nodeIds.map(() => '?').join(',');
    db.prepare(`DELETE FROM memory_workspace_fts WHERE node_id IN (${marks})`).run(...nodeIds);
    db.prepare(`DELETE FROM memory_workspace_links WHERE from_node_id IN (${marks})`).run(...nodeIds);
    db.prepare(`DELETE FROM memory_workspace_revisions WHERE node_id IN (${marks})`).run(...nodeIds);
  }
  db.prepare('DELETE FROM memory_workspace_events WHERE assistant_id = ?').run(assistantId);
  db.prepare('DELETE FROM memory_workspace_reviews WHERE assistant_id = ?').run(assistantId);
  db.prepare('DELETE FROM memory_workspace_nodes WHERE assistant_id = ?').run(assistantId);
  db.prepare('DELETE FROM tool_permissions WHERE scope = ?').run(`assistant:${assistantId}`);
  return { projects, settings: settingsChanged };
}
