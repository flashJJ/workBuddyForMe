import {
  createAssistantRepository,
  createDocumentRepository,
  createKnowledgeRepository,
  createProjectRepository,
  createScheduledTaskRepository,
  createTaskRunRepository,
  createWorkflowRepository,
} from '@wbfm/database';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../services/base/deps';
import { describeUserConfig } from './commands';
import { runAutomationReadCommand } from './commands/automation';

/**
 * v7.56：首批只读命令 handler（项目/助手/知识库/任务/工作流/日程/工作目录）。
 * 只读取既有仓储与组装后的摘要，不写库、不改配置、不调用 UI。
 */

type CommandResult = WbfmOpsResult | Promise<WbfmOpsResult>;

function readString(args: Record<string, unknown>, key: string): string | null {
  const value = args[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function fail(commandId: string, reason: string, nextActions: string[], card: WbfmOpsResult['card']): WbfmOpsResult {
  return { ok: false, commandId, reason, nextActions, card };
}

function ok(commandId: string, data: unknown, card: WbfmOpsResult['card']): WbfmOpsResult {
  return { ok: true, commandId, data, card };
}

export function runReadCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Record<string, unknown>,
): CommandResult {
  const db = deps.db;
  switch (commandId) {
    case 'project.list': {
      const items = createProjectRepository(db)
        .listAll()
        .map((project) => ({
          id: project.id,
          name: project.name,
          defaultAssistantId: project.defaultAssistantId,
          knowledgeBaseIds: project.knowledgeBaseIds,
          workingDirectory: project.workingDirectory,
          pinned: project.pinned,
        }));
      return ok(commandId, { items, total: items.length }, 'list');
    }
    case 'project.describe': {
      const projectId = readString(args, 'projectId');
      if (!projectId) return fail(commandId, 'invalid_args', ['调用 wbfm_describe 查看 project.describe 的参数 schema'], 'describe');
      const project = createProjectRepository(db).findById(projectId);
      if (!project) {
        return fail(commandId, 'project_not_found', ['先调用 wbfm_explain 并传 commandId="project.list" 获取可用项目 id'], 'describe');
      }
      const kbRepo = createKnowledgeRepository(db);
      const assistant = project.defaultAssistantId
        ? createAssistantRepository(db).findById(project.defaultAssistantId)
        : null;
      return ok(
        commandId,
        {
          id: project.id,
          name: project.name,
          description: project.description,
          instructions: project.instructions,
          defaultAssistantId: project.defaultAssistantId,
          defaultAssistantName: assistant?.name ?? null,
          knowledgeBaseIds: project.knowledgeBaseIds,
          knowledgeBases: project.knowledgeBaseIds.map((id) => ({ id, name: kbRepo.findById(id)?.name ?? id })),
          workingDirectory: project.workingDirectory,
          pinned: project.pinned,
          archivedAt: project.archivedAt,
        },
        'describe',
      );
    }
    case 'assistant.list': {
      const items = createAssistantRepository(db)
        .list()
        .map((assistant) => ({
          id: assistant.id,
          name: assistant.name,
          isBuiltin: assistant.isBuiltin,
          modelId: assistant.modelId,
          knowledgeBaseIds: assistant.knowledgeBaseIds,
          enabledTools: assistant.enabledTools,
          skillNames: assistant.skillNames,
          memoryEnabled: assistant.memoryEnabled,
        }));
      return ok(commandId, { items, total: items.length }, 'list');
    }
    case 'assistant.describe': {
      const assistantId = readString(args, 'assistantId');
      if (!assistantId) return fail(commandId, 'invalid_args', ['调用 wbfm_describe 查看 assistant.describe 的参数 schema'], 'describe');
      const assistant = createAssistantRepository(db).findById(assistantId);
      if (!assistant) {
        return fail(commandId, 'assistant_not_found', ['先调用 wbfm_explain 并传 commandId="assistant.list" 获取可用助手 id'], 'describe');
      }
      const kbRepo = createKnowledgeRepository(db);
      return ok(
        commandId,
        {
          id: assistant.id,
          name: assistant.name,
          isBuiltin: assistant.isBuiltin,
          modelId: assistant.modelId,
          fallbackModelIds: assistant.fallbackModelIds ?? (assistant.fallbackModelId ? [assistant.fallbackModelId] : []),
          memoryEnabled: assistant.memoryEnabled,
          knowledgeBaseIds: assistant.knowledgeBaseIds,
          knowledgeBases: assistant.knowledgeBaseIds.map((id) => ({ id, name: kbRepo.findById(id)?.name ?? id })),
          skillNames: assistant.skillNames,
          enabledTools: assistant.enabledTools,
        },
        'describe',
      );
    }
    case 'knowledge.list': {
      const items = createKnowledgeRepository(db)
        .list()
        .map((kb) => ({ id: kb.id, name: kb.name, description: kb.description, documentCount: kb.documentCount }));
      return ok(commandId, { items, total: items.length }, 'list');
    }
    case 'knowledge.describe': {
      const knowledgeBaseId = readString(args, 'knowledgeBaseId');
      if (!knowledgeBaseId) return fail(commandId, 'invalid_args', ['调用 wbfm_describe 查看 knowledge.describe 的参数 schema'], 'describe');
      const kb = createKnowledgeRepository(db).findById(knowledgeBaseId);
      if (!kb) {
        return fail(commandId, 'knowledge_base_not_found', ['先调用 wbfm_explain 并传 commandId="knowledge.list" 获取可用知识库 id'], 'describe');
      }
      const documents = createDocumentRepository(db)
        .listByKnowledgeBase(kb.id)
        .slice(0, 50)
        .map((doc) => ({ id: doc.id, filename: doc.filename, status: doc.status, byteSize: doc.byteSize }));
      return ok(
        commandId,
        { id: kb.id, name: kb.name, description: kb.description, documentCount: kb.documentCount, documents },
        'describe',
      );
    }
    case 'task.list': {
      const items = createTaskRunRepository(db)
        .listAllRuns(50)
        .map((run) => ({
          id: run.id,
          conversationId: run.conversationId,
          assistantId: run.assistantId,
          goal: run.goal,
          status: run.status,
          stepCount: run.stepCount,
          createdAt: run.createdAt,
          finishedAt: run.finishedAt,
        }));
      return ok(commandId, { items, total: items.length }, 'list');
    }
    case 'workflow.list': {
      const items = createWorkflowRepository(db)
        .listWorkflows(100)
        .map((workflow) => ({
          id: workflow.id,
          name: workflow.name,
          status: workflow.status,
          currentVersion: workflow.currentVersion,
          publishedVersion: workflow.publishedVersion,
        }));
      return ok(commandId, { items, total: items.length }, 'list');
    }
    case 'schedule.list': {
      const items = createScheduledTaskRepository(db, { computeNextRunMs: () => 0 })
        .listAll()
        .map((task) => ({
          id: task.id,
          assistantId: task.assistantId,
          kind: task.kind,
          text: task.text,
          enabled: task.enabled,
          nextRunAt: task.nextRunAt,
          lastFiredAt: task.lastFiredAt,
        }));
      return ok(commandId, { items, total: items.length }, 'list');
    }
    case 'workspace.describe': {
      const projects = createProjectRepository(db)
        .listAll()
        .map((project) => ({
          id: project.id,
          name: project.name,
          workingDirectory: project.workingDirectory,
        }));
      return ok(
        commandId,
        {
          projects,
          withWorkingDirectory: projects.filter((project) => Boolean(project.workingDirectory)).length,
          policyNote:
            '工作目录仅作为项目上下文中的路径参考，不授予任何文件访问/写入权限；实际文件操作仍需按工具权限与审批确认。',
        },
        'explain',
      );
    }
    case 'audit.list': {
      const rawLimit = typeof args.limit === 'number' ? Math.floor(args.limit) : 20;
      const limit = Math.min(Math.max(rawLimit, 1), 50);
      const page = deps.audit?.list({ kind: 'ops_command', limit });
      if (!page) return fail(commandId, 'audit_unavailable', ['当前环境未启用审计账本'], 'list');
      const items = page.events.map((event) => ({
        seq: event.seq,
        createdAt: event.createdAt,
        kind: event.kind,
        actor: event.actor,
        tool: event.tool,
        decision: event.decision,
        reasonCode: event.reasonCode,
        outcome: event.outcome,
      }));
      return ok(commandId, { items, total: items.length, nextCursor: page.nextCursor }, 'list');
    }
    case 'config.describe':
      return describeUserConfig(deps, commandId);
    default: {
      const automation = runAutomationReadCommand(deps, commandId, args);
      return automation ?? fail(commandId, 'command_not_implemented', ['调用 wbfm_help 查看已开放的只读命令'], 'describe');
    }
  }
}
