import {
  createAssistantRepository,
  createKnowledgeRepository,
  createProjectRepository,
} from '@wbfm/database';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import { createAssistantsService } from '../services/assistant/assistant-service';
import { createProjectService } from '../services/assistant/service/project-service';
import { createKnowledgeService } from '../services/knowledge/knowledge-service';
import type { ServiceDeps } from '../services/base/deps';
import {
  fail,
  fromError,
  previewAppSettingsCommand,
  previewGlobalDefaultsCommand,
  previewMcpServerEnabledCommand,
  previewProjectSetupCommand,
  previewSkillEnabledCommand,
  previewVoiceSettingsCommand,
  runAppSettingsCommand,
  runGlobalDefaultsCommand,
  runMcpServerEnabledCommand,
  runProjectSetupCommand,
  runSkillEnabledCommand,
  runVoiceSettingsCommand,
  str,
  strList,
  type Args,
} from './commands';

/** v7.57：写命令 handler（全部复用应用服务，不绕过硬校验/生命周期清理） */

/** 预览：dry-run/diff 与影响摘要（不写入，不产生副作用） */
export function previewWriteCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  const db = deps.db;
  switch (commandId) {
    case 'project.create': {
      const effects: Record<string, unknown> = { name: str(args, 'name') };
      if (strList(args, 'knowledgeBaseIds')) effects.knowledgeBaseIds = strList(args, 'knowledgeBaseIds');
      if (str(args, 'defaultAssistantId')) effects.defaultAssistantId = str(args, 'defaultAssistantId');
      return {
        ok: true,
        commandId,
        card: 'preview',
        data: {
          action: 'create',
          entity: 'project',
          summary: `将创建项目「${str(args, 'name') ?? ''}」`,
          effects,
          risk: 'write',
        },
      };
    }
    case 'project.update': {
      const projectId = str(args, 'projectId') ?? '';
      const existing = createProjectRepository(db).findById(projectId);
      if (!existing) {
        return fail(commandId, 'project_not_found', ['先调用 wbfm_explain 并传 commandId="project.list" 获取可用项目 id']);
      }
      const changes: Array<{ field: string; before: unknown; after: unknown }> = [];
      const nextName = str(args, 'name');
      if (nextName !== undefined && nextName !== existing.name) changes.push({ field: 'name', before: existing.name, after: nextName });
      const nextInstructions = str(args, 'instructions');
      if (nextInstructions !== undefined && nextInstructions !== existing.instructions) changes.push({ field: 'instructions', before: existing.instructions, after: nextInstructions });
      const nextKbs = strList(args, 'knowledgeBaseIds');
      if (nextKbs !== undefined && JSON.stringify(nextKbs) !== JSON.stringify(existing.knowledgeBaseIds)) changes.push({ field: 'knowledgeBaseIds', before: existing.knowledgeBaseIds, after: nextKbs });
      const nextDefault = str(args, 'defaultAssistantId');
      if (nextDefault !== undefined && nextDefault !== existing.defaultAssistantId) changes.push({ field: 'defaultAssistantId', before: existing.defaultAssistantId, after: nextDefault });
      if (typeof args.pinned === 'boolean' && args.pinned !== existing.pinned) changes.push({ field: 'pinned', before: existing.pinned, after: args.pinned });
      return {
        ok: true,
        commandId,
        card: 'preview',
        data: {
          action: 'update',
          entity: 'project',
          targetId: projectId,
          summary: changes.length > 0 ? `将更新项目「${existing.name}」的 ${changes.map((item) => item.field).join('、')}` : '未检测到变更（执行将不修改任何内容）',
          changes,
          risk: 'write',
        },
      };
    }
    case 'assistant.update': {
      const assistantId = str(args, 'assistantId') ?? '';
      const existing = createAssistantRepository(db).findById(assistantId);
      if (!existing) {
        return fail(commandId, 'assistant_not_found', ['先调用 wbfm_explain 并传 commandId="assistant.list" 获取可用助手 id']);
      }
      const changes: Array<{ field: string; before: unknown; after: unknown }> = [];
      const nextKbs = strList(args, 'knowledgeBaseIds');
      if (nextKbs !== undefined && JSON.stringify(nextKbs) !== JSON.stringify(existing.knowledgeBaseIds)) changes.push({ field: 'knowledgeBaseIds', before: existing.knowledgeBaseIds, after: nextKbs });
      const nextTools = strList(args, 'enabledTools');
      if (nextTools !== undefined && JSON.stringify(nextTools) !== JSON.stringify(existing.enabledTools)) changes.push({ field: 'enabledTools', before: existing.enabledTools, after: nextTools });
      const nextSkills = strList(args, 'skillNames');
      if (nextSkills !== undefined && JSON.stringify(nextSkills) !== JSON.stringify(existing.skillNames)) changes.push({ field: 'skillNames', before: existing.skillNames, after: nextSkills });
      if (typeof args.memoryEnabled === 'boolean' && args.memoryEnabled !== existing.memoryEnabled) changes.push({ field: 'memoryEnabled', before: existing.memoryEnabled, after: args.memoryEnabled });
      const nextModel = str(args, 'modelId');
      if (nextModel !== undefined && nextModel !== (existing.modelId ?? '')) changes.push({ field: 'modelId', before: existing.modelId, after: nextModel });
      return {
        ok: true,
        commandId,
        card: 'preview',
        data: {
          action: 'update',
          entity: 'assistant',
          targetId: assistantId,
          summary: changes.length > 0 ? `将更新助手「${existing.name}」的 ${changes.map((item) => item.field).join('、')}` : '未检测到变更',
          changes,
          risk: 'write',
        },
      };
    }
    case 'knowledge.create': {
      const kb = createKnowledgeRepository(db);
      const name = str(args, 'name') ?? '';
      const duplicate = kb.list().some((item) => item.name === name.trim());
      return {
        ok: true,
        commandId,
        card: 'preview',
        data: {
          action: 'create',
          entity: 'knowledge_base',
          summary: duplicate ? `将创建同名知识库「${name}」（当前已存在同名库）` : `将创建知识库「${name}」`,
          effects: { name, chunkSize: args.chunkSize ?? 500, chunkOverlap: args.chunkOverlap ?? 80 },
          risk: 'write',
        },
      };
    }
    case 'task.cancel': {
      const runId = str(args, 'runId') ?? '';
      const active = deps.taskRunner?.isActive(runId) ?? false;
      if (!deps.taskRunner) return fail(commandId, 'task_runner_unavailable', ['当前环境未启用任务运行器']);
      if (!active) return fail(commandId, 'task_not_active', ['先调用 wbfm_explain 并传 commandId="task.list" 查看运行中的任务']);
      return {
        ok: true,
        commandId,
        card: 'preview',
        data: { action: 'cancel', entity: 'task_run', targetId: runId, summary: `将请求取消任务运行 ${runId}`, risk: 'write' },
      };
    }
    case 'config.set-global-defaults':
      return previewGlobalDefaultsCommand(deps, commandId, args);
    case 'recipe.project-setup':
      return previewProjectSetupCommand(deps, commandId, args);
    case 'config.set-voice': return previewVoiceSettingsCommand(deps, commandId, args);
    case 'config.set-app': return previewAppSettingsCommand(deps, commandId, args);
    case 'mcp.set-server-enabled': return previewMcpServerEnabledCommand(deps, commandId, args);
    case 'skill.set-enabled': return previewSkillEnabledCommand(deps, commandId, args);
    default:
      return fail(commandId, 'command_not_implemented', ['调用 wbfm_help 查看可用命令']);
  }
}

/** 执行写命令（令牌/幂等由 execute 层校验；此处只做业务写入） */
export async function runWriteCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): Promise<WbfmOpsResult> {
  try {
    switch (commandId) {
      case 'project.create': {
        const project = createProjectService(deps).create({
          name: str(args, 'name') ?? '',
          ...(str(args, 'instructions') !== undefined ? { instructions: str(args, 'instructions')! } : {}),
          ...(strList(args, 'knowledgeBaseIds') ? { knowledgeBaseIds: strList(args, 'knowledgeBaseIds')! } : {}),
          ...(str(args, 'defaultAssistantId') ? { defaultAssistantId: str(args, 'defaultAssistantId')! } : {}),
          ...(str(args, 'workingDirectory') ? { workingDirectory: str(args, 'workingDirectory')! } : {}),
        });
        return {
          ok: true,
          commandId,
          card: 'result',
          data: { project, actions: [{ kind: 'open-ui', label: '打开项目查看', target: `/projects/${project.id}` }, { kind: 'view-audit', label: '查看审计' }] },
        };
      }
      case 'project.update': {
        const projectId = str(args, 'projectId') ?? '';
        const patch: Record<string, unknown> = {};
        if (str(args, 'name') !== undefined) patch.name = str(args, 'name');
        if (str(args, 'instructions') !== undefined) patch.instructions = str(args, 'instructions');
        if (strList(args, 'knowledgeBaseIds') !== undefined) patch.knowledgeBaseIds = strList(args, 'knowledgeBaseIds');
        if (str(args, 'defaultAssistantId') !== undefined) patch.defaultAssistantId = str(args, 'defaultAssistantId');
        if (typeof args.pinned === 'boolean') patch.pinned = args.pinned;
        const project = createProjectService(deps).update(projectId, patch as never);
        return {
          ok: true,
          commandId,
          card: 'result',
          data: { project, actions: [{ kind: 'open-ui', label: '打开项目查看', target: `/projects/${projectId}` }, { kind: 'view-audit', label: '查看审计' }] },
        };
      }
      case 'assistant.update': {
        const assistantId = str(args, 'assistantId') ?? '';
        const patch: Record<string, unknown> = {};
        if (strList(args, 'knowledgeBaseIds') !== undefined) patch.knowledgeBaseIds = strList(args, 'knowledgeBaseIds');
        if (strList(args, 'enabledTools') !== undefined) patch.enabledTools = strList(args, 'enabledTools');
        if (strList(args, 'skillNames') !== undefined) patch.skillNames = strList(args, 'skillNames');
        if (typeof args.memoryEnabled === 'boolean') patch.memoryEnabled = args.memoryEnabled;
        if (str(args, 'modelId') !== undefined) patch.modelId = str(args, 'modelId');
        const assistant = createAssistantsService(deps).update(assistantId, patch as never);
        return {
          ok: true,
          commandId,
          card: 'result',
          data: { assistant, actions: [{ kind: 'open-ui', label: '打开助手设置', target: `/settings` }, { kind: 'view-audit', label: '查看审计' }] },
        };
      }
      case 'knowledge.create': {
        const kb = createKnowledgeService(deps).create({
          name: str(args, 'name') ?? '',
          description: str(args, 'description') ?? '',
          chunkSize: typeof args.chunkSize === 'number' ? args.chunkSize : 500,
          chunkOverlap: typeof args.chunkOverlap === 'number' ? args.chunkOverlap : 80,
        } as never);
        return {
          ok: true,
          commandId,
          card: 'result',
          data: { knowledgeBase: kb, actions: [{ kind: 'open-ui', label: '打开知识库', target: `/knowledge/${kb.id}` }, { kind: 'view-audit', label: '查看审计' }] },
        };
      }
      case 'task.cancel': {
        const runId = str(args, 'runId') ?? '';
        const stopped = deps.taskRunner?.stop(runId) ?? false;
        return {
          ok: stopped,
          commandId,
          card: 'result',
          ...(stopped ? {} : { reason: 'task_cancel_failed', nextActions: ['该任务可能已结束，调用 wbfm_explain commandId="task.list" 查看状态'] }),
          data: { runId, stopped, actions: [{ kind: 'view-audit', label: '查看审计' }] },
        };
      }
      case 'config.set-global-defaults':
        return runGlobalDefaultsCommand(deps, commandId, args);
      case 'recipe.project-setup':
        return runProjectSetupCommand(deps, commandId, args);
      case 'config.set-voice': return runVoiceSettingsCommand(deps, commandId, args);
      case 'config.set-app': return runAppSettingsCommand(deps, commandId, args);
      case 'mcp.set-server-enabled': return runMcpServerEnabledCommand(deps, commandId, args);
      case 'skill.set-enabled': return runSkillEnabledCommand(deps, commandId, args);
      default:
        return fail(commandId, 'command_not_implemented', ['调用 wbfm_help 查看可用命令']);
    }
  } catch (error) {
    return fromError(commandId, error);
  }
}
