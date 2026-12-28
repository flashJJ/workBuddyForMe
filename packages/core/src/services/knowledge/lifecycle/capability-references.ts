import type { DatabaseInstance } from '@wbfm/database';
import {
  filterMcpTools,
  isRecord,
  markAssistantScopeNone,
  readAppSettings,
  readBindingList,
  rewriteAssistantList,
  writeAppSettings,
} from './helpers';

/** v7.55：技能 / MCP 服务器删除的能力范围清理（全局默认、助手勾选、项目收紧） */

/** 技能删除：清理助手勾选、全局默认技能与项目允许技能（保留非空收紧，避免空数组扩权） */
export function purgeSkillReferences(
  db: DatabaseInstance,
  skillName: string,
): { assistants: number; settings: boolean } {
  const assistantRows = rewriteAssistantList(db, 'skill_names', (names) =>
    names.filter((name) => name !== skillName),
  );
  let settingsChanged = false;
  const settings = readAppSettings(db);
  if (settings) {
    const defaults = readBindingList(settings.globalDefaultSkillNames);
    const filtered = defaults.filter((name) => name !== skillName);
    if (filtered.length !== defaults.length) {
      settings.globalDefaultSkillNames = filtered;
      settingsChanged = true;
    }
    if (isRecord(settings.projectCapabilityScopes)) {
      const rules = { ...(settings.projectCapabilityScopes as Record<string, unknown>) };
      let rulesChanged = false;
      for (const [projectId, rawRule] of Object.entries(rules)) {
        if (!isRecord(rawRule) || !Array.isArray(rawRule.allowedSkills)) continue;
        const allowed = readBindingList(rawRule.allowedSkills).filter((name) => name !== skillName);
        if (allowed.length === 0) continue; // 空数组=不收紧会扩权：保留原白名单
        if (allowed.length === rawRule.allowedSkills.length) continue;
        rules[projectId] = { ...rawRule, allowedSkills: allowed };
        rulesChanged = true;
      }
      if (rulesChanged) {
        settings.projectCapabilityScopes = rules;
        settingsChanged = true;
      }
    }
    for (const row of assistantRows) {
      if (row.before.length > 0 && row.after.length === 0) {
        if (markAssistantScopeNone(settings, row.id, 'skills')) settingsChanged = true;
      }
    }
    if (settingsChanged) writeAppSettings(db, settings);
  }
  return { assistants: assistantRows.length, settings: settingsChanged };
}

/** MCP 服务器删除：清理助手工具、全局默认 MCP/工具名与项目允许工具 */
export function purgeMcpServerReferences(
  db: DatabaseInstance,
  serverName: string,
): { assistants: number; settings: boolean } {
  const assistantRows = rewriteAssistantList(db, 'enabled_tools', (tools) =>
    filterMcpTools(tools, (server) => server === serverName),
  );
  let settingsChanged = false;
  const settings = readAppSettings(db);
  if (settings) {
    const servers = readBindingList(settings.globalDefaultMcpServerNames);
    const filteredServers = servers.filter((name) => name !== serverName);
    if (filteredServers.length !== servers.length) {
      settings.globalDefaultMcpServerNames = filteredServers;
      settingsChanged = true;
    }
    const tools = readBindingList(settings.globalDefaultToolNames);
    const filteredTools = filterMcpTools(tools, (server) => server === serverName);
    if (filteredTools.length !== tools.length) {
      settings.globalDefaultToolNames = filteredTools;
      settingsChanged = true;
    }
    if (isRecord(settings.projectCapabilityScopes)) {
      const rules = { ...(settings.projectCapabilityScopes as Record<string, unknown>) };
      let rulesChanged = false;
      for (const [projectId, rawRule] of Object.entries(rules)) {
        if (!isRecord(rawRule) || !Array.isArray(rawRule.allowedTools)) continue;
        const allowed = filterMcpTools(
          readBindingList(rawRule.allowedTools),
          (server) => server === serverName,
        );
        if (allowed.length === 0 || allowed.length === rawRule.allowedTools.length) continue;
        rules[projectId] = { ...rawRule, allowedTools: allowed };
        rulesChanged = true;
      }
      if (rulesChanged) {
        settings.projectCapabilityScopes = rules;
        settingsChanged = true;
      }
    }
    if (settingsChanged) writeAppSettings(db, settings);
  }
  // 删除 MCP 服务器时同步清掉该服务器全部工具的持久授权，避免同名重建继承旧 allow
  const prefix = `mcp:${serverName}:`;
  db.prepare('DELETE FROM tool_permissions WHERE substr(tool_name, 1, ?) = ?').run(
    prefix.length,
    prefix,
  );
  return { assistants: assistantRows.length, settings: settingsChanged };
}
