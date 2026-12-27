import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../services/base/deps';
import { fail, fromError, str, type Args } from './helpers';

/** v7.60：技能与 MCP 服务器启停写命令（复用技能服务与 MCP 注册表） */

function resolveSkill(deps: ServiceDeps, args: Args) {
  const key = str(args, 'skill')?.trim() ?? '';
  return deps.skills?.list().find((skill) => skill.id === key || skill.name === key) ?? null;
}

function resolveMcpServer(deps: ServiceDeps, args: Args) {
  const key = str(args, 'server')?.trim() ?? '';
  return deps.mcp?.getServerInfos().find((server) => server.id === key || server.name === key) ?? null;
}

export function previewSkillEnabledCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  if (!deps.skills) return fail(commandId, 'skills_unavailable', ['当前环境未注入技能服务']);
  const skill = resolveSkill(deps, args);
  if (!skill) {
    return fail(commandId, 'skill_not_found', ['先调用 wbfm_explain 并传 commandId="config.describe" 查看技能 id 与名称']);
  }
  const enabled = args.enabled === true;
  const changed = skill.enabled !== enabled;
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'update',
      entity: 'skill',
      targetId: skill.id,
      summary: changed
        ? `将${enabled ? '启用' : '停用'}技能「${skill.name}」`
        : `技能「${skill.name}」已是${enabled ? '启用' : '停用'}状态（执行将不修改任何内容）`,
      changes: changed ? [{ field: 'enabled', before: skill.enabled, after: enabled }] : [],
      risk: 'write',
    },
  };
}

export function runSkillEnabledCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    if (!deps.skills) return fail(commandId, 'skills_unavailable', ['当前环境未注入技能服务']);
    const skill = resolveSkill(deps, args);
    if (!skill) {
      return fail(commandId, 'skill_not_found', ['先调用 wbfm_explain 并传 commandId="config.describe" 查看技能 id 与名称']);
    }
    const enabled = args.enabled === true;
    const updated = deps.skills.setEnabled(skill.id, enabled);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        skill: { id: updated.id, name: updated.name, enabled: updated.enabled },
        changes: skill.enabled !== updated.enabled ? [{ field: 'enabled', before: skill.enabled, after: updated.enabled }] : [],
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewMcpServerEnabledCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  if (!deps.mcp) return fail(commandId, 'mcp_unavailable', ['当前环境未注入 MCP 注册表']);
  const server = resolveMcpServer(deps, args);
  if (!server) {
    return fail(commandId, 'mcp_server_not_found', ['先调用 wbfm_explain 并传 commandId="config.describe" 查看 MCP 服务器 id 与名称']);
  }
  const enabled = args.enabled === true;
  const changed = server.enabled !== enabled;
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'update',
      entity: 'mcp_server',
      targetId: server.id,
      summary: changed
        ? `将${enabled ? '启用' : '停用'} MCP 服务器「${server.name}」`
        : `MCP 服务器「${server.name}」已是${enabled ? '启用' : '停用'}状态（执行将不修改任何内容）`,
      changes: changed ? [{ field: 'enabled', before: server.enabled, after: enabled }] : [],
      risk: 'write',
    },
  };
}

export function runMcpServerEnabledCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    if (!deps.mcp) return fail(commandId, 'mcp_unavailable', ['当前环境未注入 MCP 注册表']);
    const server = resolveMcpServer(deps, args);
    if (!server) {
      return fail(commandId, 'mcp_server_not_found', ['先调用 wbfm_explain 并传 commandId="config.describe" 查看 MCP 服务器 id 与名称']);
    }
    const enabled = args.enabled === true;
    const updated = deps.mcp.updateServer(server.id, { enabled });
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        server: { id: updated.id, name: updated.name, enabled: updated.enabled, status: updated.status, toolCount: updated.toolCount },
        changes: server.enabled !== updated.enabled ? [{ field: 'enabled', before: server.enabled, after: updated.enabled }] : [],
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
