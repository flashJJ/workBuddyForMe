import { createKnowledgeRepository, createSettingsRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import {
  resolveEffectiveCapabilityView,
  type GlobalCapabilityDefaults,
} from '@wbfm/shared/capability-scope';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../services/base/deps';
import {
  buildEffectiveCapabilityInput,
  collectCapabilityRuntime,
  readCapabilityScopeFromDb,
} from '../../tools/capability-view/runtime-scope';
import { fromError, strList, type Args } from './helpers';

/** v7.58：config.set-global-defaults —— 复用 app-settings KV 与能力解析，预览含生效前后差异 */

function normalizeGlobalSettings(deps: ServiceDeps, args: Args): Partial<GlobalCapabilityDefaults> {
  const kbRepo = createKnowledgeRepository(deps.db);
  const kbs = strList(args, 'knowledgeBaseIds');
  const skills = strList(args, 'skillNames');
  const tools = strList(args, 'toolNames');
  const servers = strList(args, 'mcpServerNames');
  for (const id of kbs ?? []) {
    if (!kbRepo.findById(id)) throw ApiError.validation(`绑定的知识库不存在：${id}`);
  }
  const skillSet = new Set(
    (deps.db.prepare('SELECT name FROM skills_state').all() as Array<{ name: string }>).map((row) => row.name),
  );
  for (const name of skills ?? []) {
    if (!skillSet.has(name)) throw ApiError.validation(`技能不存在或未安装：${name}`);
  }
  const serverSet = new Set(
    (deps.db.prepare('SELECT name FROM mcp_servers').all() as Array<{ name: string }>).map((row) => row.name),
  );
  for (const name of servers ?? []) {
    if (!serverSet.has(name)) throw ApiError.validation(`MCP 服务器不存在：${name}`);
  }
  return {
    ...(kbs !== undefined ? { knowledgeBaseIds: [...new Set(kbs)] } : {}),
    ...(skills !== undefined ? { skillNames: [...new Set(skills)] } : {}),
    ...(tools !== undefined ? { toolNames: [...new Set(tools)] } : {}),
    ...(servers !== undefined ? { mcpServerNames: [...new Set(servers)] } : {}),
  };
}

/** 以「全继承的默认助手」视角解析全局默认能力生效结果 */
function effectiveFromGlobals(deps: ServiceDeps, globalDefaults: GlobalCapabilityDefaults) {
  const snapshot = collectCapabilityRuntime({ db: deps.db, skills: deps.skills, mcp: deps.mcp });
  const fullDefaults = {
    knowledgeBaseIds: [...(globalDefaults.knowledgeBaseIds ?? [])],
    skillNames: [...(globalDefaults.skillNames ?? [])],
    toolNames: [...(globalDefaults.toolNames ?? [])],
    mcpServerNames: [...(globalDefaults.mcpServerNames ?? [])],
  };
  const view = resolveEffectiveCapabilityView(
    buildEffectiveCapabilityInput(
      { db: deps.db },
      { enabledTools: [], skillNames: [], knowledgeBaseIds: [] },
      {
        session: 'chat',
        projectId: null,
        assistantScopes: { skills: 'inherit', tools: 'inherit', knowledge: 'inherit' },
        effectiveKnowledgeBaseIds: fullDefaults.knowledgeBaseIds,
        runtime: { ...snapshot, settings: { ...snapshot.settings, globalDefaults: fullDefaults } },
      },
    ),
  );
  return {
    knowledgeBases: view.knowledgeBases.available,
    skills: view.skills.available,
    tools: view.tools.available,
  };
}

export function previewGlobalDefaultsCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const changes = normalizeGlobalSettings(deps, args);
    const before = readCapabilityScopeFromDb(deps.db).globalDefaults;
    const after: GlobalCapabilityDefaults = {
      knowledgeBaseIds: changes.knowledgeBaseIds ?? before.knowledgeBaseIds,
      skillNames: changes.skillNames ?? before.skillNames,
      toolNames: changes.toolNames ?? before.toolNames,
      mcpServerNames: changes.mcpServerNames ?? before.mcpServerNames,
    };
    const fields = Object.keys(changes);
    const beforeRecord: Record<string, unknown> = { ...before };
    const changesRecord: Record<string, unknown> = { ...changes };
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'global_defaults',
        summary: fields.length > 0 ? `将更新全局默认：${fields.join('、')}` : '未提供变更字段',
        changes: fields.map((field) => ({
          field,
          before: beforeRecord[field],
          after: changesRecord[field],
        })),
        effective: {
          before: effectiveFromGlobals(deps, before),
          after: effectiveFromGlobals(deps, after),
        },
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runGlobalDefaultsCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const changes = normalizeGlobalSettings(deps, args);
    const repo = createSettingsRepository(deps.db);
    const current = repo.getJson<Record<string, unknown>>('app-settings', {});
    const next = {
      ...current,
      ...(changes.knowledgeBaseIds !== undefined ? { globalDefaultKnowledgeBaseIds: changes.knowledgeBaseIds } : {}),
      ...(changes.skillNames !== undefined ? { globalDefaultSkillNames: changes.skillNames } : {}),
      ...(changes.toolNames !== undefined ? { globalDefaultToolNames: changes.toolNames } : {}),
      ...(changes.mcpServerNames !== undefined ? { globalDefaultMcpServerNames: changes.mcpServerNames } : {}),
    };
    repo.setJson('app-settings', next);
    const after = readCapabilityScopeFromDb(deps.db).globalDefaults;
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        settings: after,
        effective: { after: effectiveFromGlobals(deps, after) },
        actions: [
          { kind: 'open-ui', label: '打开能力设置', target: '/settings' },
          { kind: 'view-audit', label: '查看审计' },
        ],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
