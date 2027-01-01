import type { DatabaseInstance } from '@wbfm/database';
import {
  filterMcpTools,
  isRecord,
  markAssistantScopeNone,
  nowIso,
  parseJsonArray,
  readAppSettings,
  readBindingList,
  rewriteCheckpointSubtasks,
  rewriteWorkflowGraphs,
  writeAppSettings,
} from './helpers';

/**
 * v7.55：历史悬空引用幂等归一（repair）。
 * 规则与删除清理 / 恢复归一一致：只移除或清空指向不存在实体的引用，不新增绑定；
 * 第二次调用必须为零变更（幂等）。生产启动在技能对齐后调用一次。
 */

export interface RepairBindingsResult {
  assistants: number;
  projects: number;
  workflowVersions: number;
  checkpoints: number;
  meetingGrants: number;
  settings: boolean;
}

function idSet(db: DatabaseInstance, sql: string, column: string): Set<string> {
  const rows = db.prepare(sql).all() as Array<Record<string, unknown>>;
  return new Set(rows.map((row) => String(row[column] ?? '')).filter(Boolean));
}

export function repairDanglingBindings(db: DatabaseInstance): RepairBindingsResult {
  const kbIds = idSet(db, 'SELECT id FROM knowledge_bases', 'id');
  const assistantIds = idSet(db, 'SELECT id FROM assistants', 'id');
  const skillNames = idSet(db, 'SELECT name FROM skills_state', 'name');
  const mcpServers = idSet(db, 'SELECT name FROM mcp_servers', 'name');
  const ts = nowIso();

  let assistants = 0;
  const emptiedKnowledge: string[] = [];
  const emptiedSkills: string[] = [];
  const assistantRows = db
    .prepare('SELECT id, knowledge_base_ids, skill_names, enabled_tools FROM assistants')
    .all() as Array<{
    id: string;
    knowledge_base_ids: string;
    skill_names: string;
    enabled_tools: string;
  }>;
  for (const row of assistantRows) {
    const kbs = parseJsonArray(row.knowledge_base_ids);
    const nextKbs = kbs.filter((id) => kbIds.has(id));
    const skills = parseJsonArray(row.skill_names);
    const nextSkills = skills.filter((name) => skillNames.has(name));
    const tools = parseJsonArray(row.enabled_tools);
    const nextTools = filterMcpTools(tools, (server) => !mcpServers.has(server));
    const changed =
      nextKbs.length !== kbs.length ||
      nextSkills.length !== skills.length ||
      nextTools.length !== tools.length;
    if (!changed) continue;
    db.prepare(
      `UPDATE assistants SET knowledge_base_ids = ?, skill_names = ?, enabled_tools = ?, updated_at = ?
       WHERE id = ?`,
    ).run(JSON.stringify(nextKbs), JSON.stringify(nextSkills), JSON.stringify(nextTools), ts, row.id);
    assistants++;
    if (kbs.length > 0 && nextKbs.length === 0) emptiedKnowledge.push(row.id);
    if (skills.length > 0 && nextSkills.length === 0) emptiedSkills.push(row.id);
  }

  let projects = 0;
  const projectRows = db
    .prepare('SELECT id, knowledge_base_ids, default_assistant_id FROM projects')
    .all() as Array<{ id: string; knowledge_base_ids: string; default_assistant_id: string | null }>;
  for (const row of projectRows) {
    const kbs = parseJsonArray(row.knowledge_base_ids);
    const nextKbs = kbs.filter((id) => kbIds.has(id));
    const nextDefault =
      row.default_assistant_id && !assistantIds.has(row.default_assistant_id)
        ? null
        : row.default_assistant_id;
    if (nextKbs.length === kbs.length && nextDefault === row.default_assistant_id) continue;
    db.prepare(
      'UPDATE projects SET knowledge_base_ids = ?, default_assistant_id = ?, updated_at = ? WHERE id = ?',
    ).run(JSON.stringify(nextKbs), nextDefault, ts, row.id);
    projects++;
  }

  const workflowVersions = rewriteWorkflowGraphs(db, (id) => !kbIds.has(id));
  const checkpoints = rewriteCheckpointSubtasks(db, (id) => !kbIds.has(id));

  let meetingGrants = 0;
  const grantRows = db
    .prepare('SELECT meeting_id, knowledge_base_id FROM meeting_capability_grants WHERE knowledge_base_id IS NOT NULL')
    .all() as Array<{ meeting_id: string; knowledge_base_id: string }>;
  for (const row of grantRows) {
    if (kbIds.has(row.knowledge_base_id)) continue;
    db.prepare(
      `UPDATE meeting_capability_grants
       SET enabled = 0, knowledge_base_id = NULL, grant_version = grant_version + 1, updated_at = ?
       WHERE meeting_id = ?`,
    ).run(ts, row.meeting_id);
    meetingGrants++;
  }

  let settings = false;
  const current = readAppSettings(db);
  if (current) {
    const filterSettingList = (
      key: string,
      keep: (item: string) => boolean,
      map?: (list: string[]) => string[],
    ): void => {
      const before = readBindingList(current[key]);
      if (before.length === 0 && current[key] === undefined) return;
      const after = map ? map(before) : before.filter(keep);
      if (after.length === before.length && after.every((item, i) => item === before[i])) return;
      current[key] = after;
      settings = true;
    };
    filterSettingList('globalDefaultKnowledgeBaseIds', (id) => kbIds.has(id));
    filterSettingList('globalDefaultSkillNames', (name) => skillNames.has(name));
    filterSettingList('globalDefaultMcpServerNames', (name) => mcpServers.has(name));
    filterSettingList('globalDefaultToolNames', () => true, (list) =>
      filterMcpTools(list, (server) => !mcpServers.has(server)),
    );

    if (isRecord(current.assistantCapabilityScopes)) {
      const scopes = { ...(current.assistantCapabilityScopes as Record<string, unknown>) };
      let scopesChanged = false;
      for (const key of Object.keys(scopes)) {
        if (assistantIds.has(key)) continue;
        delete scopes[key];
        scopesChanged = true;
      }
      if (scopesChanged) {
        current.assistantCapabilityScopes = scopes;
        settings = true;
      }
    }
    for (const id of emptiedKnowledge) {
      if (markAssistantScopeNone(current, id, 'knowledge')) settings = true;
    }
    for (const id of emptiedSkills) {
      if (markAssistantScopeNone(current, id, 'skills')) settings = true;
    }
    if (isRecord(current.projectCapabilityScopes)) {
      const rules = { ...(current.projectCapabilityScopes as Record<string, unknown>) };
      let rulesChanged = false;
      for (const [projectId, rawRule] of Object.entries(rules)) {
        if (!isRecord(rawRule)) continue;
        const nextRule = { ...rawRule };
        let ruleChanged = false;
        if (Array.isArray(rawRule.allowedSkills)) {
          const allowed = readBindingList(rawRule.allowedSkills).filter((name) => skillNames.has(name));
          if (allowed.length > 0 && allowed.length !== rawRule.allowedSkills.length) {
            nextRule.allowedSkills = allowed;
            ruleChanged = true;
          }
        }
        if (Array.isArray(rawRule.allowedTools)) {
          const allowed = filterMcpTools(
            readBindingList(rawRule.allowedTools),
            (server) => !mcpServers.has(server),
          );
          if (allowed.length > 0 && allowed.length !== rawRule.allowedTools.length) {
            nextRule.allowedTools = allowed;
            ruleChanged = true;
          }
        }
        if (!ruleChanged) continue;
        rules[projectId] = nextRule;
        rulesChanged = true;
      }
      if (rulesChanged) {
        current.projectCapabilityScopes = rules;
        settings = true;
      }
    }
    if (settings) writeAppSettings(db, current);
  }

  return { assistants, projects, workflowVersions, checkpoints, meetingGrants, settings };
}
