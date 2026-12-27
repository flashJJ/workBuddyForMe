import {
  createConversationRepository,
  createDocumentRepository,
  createKnowledgeRepository,
  createWorkflowRunRepository,
} from '@wbfm/database';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import { bool, num, str, type Args } from './shared';

/** v7.61：日常代办只读命令（文档列表/会话列表与搜索/MCP 工具/技能详情/工作流运行） */

function ok(commandId: string, data: unknown, card: WbfmOpsResult['card']): WbfmOpsResult {
  return { ok: true, commandId, data, card };
}

function readFail(
  commandId: string,
  reason: string,
  nextActions: string[],
  card: WbfmOpsResult['card'],
): WbfmOpsResult {
  return { ok: false, commandId, reason, nextActions, card };
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  const raw = value === undefined ? fallback : Math.floor(value);
  return Math.min(Math.max(raw, min), max);
}

function parseKind(args: Args): 'work' | 'pet' | 'ops' | undefined {
  const kind = str(args, 'kind');
  return kind === 'work' || kind === 'pet' || kind === 'ops' ? kind : undefined;
}

function conversationItem(conversation: {
  id: string;
  assistantId: string;
  title: string;
  kind?: 'work' | 'pet' | 'ops';
  projectId?: string | null;
  pinned?: boolean;
  archivedAt?: string | null;
  lastMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
}) {
  return {
    id: conversation.id,
    assistantId: conversation.assistantId,
    title: conversation.title,
    kind: conversation.kind ?? 'work',
    projectId: conversation.projectId ?? null,
    pinned: Boolean(conversation.pinned),
    archivedAt: conversation.archivedAt ?? null,
    lastMessageAt: conversation.lastMessageAt,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  };
}

export function runAutomationRead(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult | null {
  switch (commandId) {
    case 'document.list': {
      const knowledgeBaseId = str(args, 'knowledgeBaseId')?.trim() ?? '';
      if (!knowledgeBaseId) return readFail(commandId, 'invalid_args', ['提供 knowledgeBaseId'], 'list');
      if (!createKnowledgeRepository(deps.db).findById(knowledgeBaseId)) {
        return readFail(commandId, 'knowledge_base_not_found', ['先调用 wbfm_explain 并传 commandId="knowledge.list" 获取知识库 id'], 'list');
      }
      const documents = createDocumentRepository(deps.db).listByKnowledgeBase(knowledgeBaseId, str(args, 'q'));
      const items = documents.slice(0, 50).map((doc) => ({
        id: doc.id,
        knowledgeBaseId: doc.knowledgeBaseId,
        filename: doc.filename,
        fileType: doc.fileType,
        byteSize: doc.byteSize,
        status: doc.status,
        chunkCount: doc.chunkCount,
        parseVersion: doc.parseVersion,
      }));
      return ok(commandId, { knowledgeBaseId, items, total: items.length }, 'list');
    }
    case 'conversation.list': {
      const projectRaw = str(args, 'projectId');
      const projectId = projectRaw === undefined ? undefined : projectRaw === 'none' ? null : projectRaw;
      const items = createConversationRepository(deps.db)
        .query({
          ...(str(args, 'assistantId') ? { assistantId: str(args, 'assistantId')! } : {}),
          ...(parseKind(args) ? { kind: parseKind(args)! } : {}),
          projectId,
          ...(str(args, 'q') ? { q: str(args, 'q')! } : {}),
          includeArchived: bool(args, 'includeArchived') === true,
          limit: clampInt(num(args, 'limit'), 100, 1, 200),
          offset: Math.max(Math.floor(num(args, 'offset') ?? 0), 0),
        })
        .map(conversationItem);
      return ok(commandId, { items, total: items.length }, 'list');
    }
    case 'conversation.search': {
      const query = (str(args, 'query') ?? '').trim();
      if (!query) return readFail(commandId, 'invalid_args', ['提供非空的 query 关键词'], 'list');
      const items = createConversationRepository(deps.db)
        .query({
          q: query,
          ...(parseKind(args) ? { kind: parseKind(args)! } : {}),
          includeArchived: bool(args, 'includeArchived') === true,
          limit: clampInt(num(args, 'limit'), 20, 1, 50),
        })
        .map(conversationItem);
      return ok(commandId, { query, items, total: items.length }, 'list');
    }
    case 'mcp.tools': {
      if (!deps.mcp) return readFail(commandId, 'mcp_unavailable', ['当前环境未注入 MCP 注册表'], 'list');
      const key = (str(args, 'server') ?? '').trim();
      let serverName: string | null = null;
      if (key) {
        const server = deps.mcp.getServerInfos().find((item) => item.id === key || item.name === key);
        if (!server) {
          return readFail(commandId, 'mcp_server_not_found', ['先调用 wbfm_explain 并传 commandId="config.describe" 查看 MCP 服务器 id 与名称'], 'list');
        }
        serverName = server.name;
      }
      const items = deps.mcp
        .getTools()
        .filter((tool) => !serverName || tool.serverName === serverName)
        .slice(0, 100)
        .map((tool) => ({
          serverName: tool.serverName,
          name: tool.name,
          qualifiedName: tool.qualifiedName,
          description: (tool.description ?? '').slice(0, 200),
          permission: tool.permission ?? 'write',
        }));
      return ok(commandId, { items, total: items.length }, 'list');
    }
    case 'skill.describe': {
      if (!deps.skills) return readFail(commandId, 'skills_unavailable', ['当前环境未注入技能服务'], 'describe');
      const key = (str(args, 'skill') ?? '').trim();
      const skill = deps.skills.list().find((item) => item.id === key || item.name === key);
      if (!skill) {
        return readFail(commandId, 'skill_not_found', ['先调用 wbfm_explain 并传 commandId="config.describe" 查看技能 id 与名称'], 'describe');
      }
      const manifest = skill.manifest;
      return ok(
        commandId,
        {
          id: skill.id,
          name: skill.name,
          enabled: skill.enabled,
          available: skill.exists && !skill.error,
          error: skill.error,
          description: manifest?.description ?? null,
          version: manifest?.version ?? null,
          permissions: manifest?.permissions ?? [],
          allowedTools: manifest?.allowedTools ?? [],
          promptTemplateCount: manifest?.promptTemplates.length ?? 0,
          exampleCount: manifest?.examples.length ?? 0,
          author: manifest?.author ?? null,
        },
        'describe',
      );
    }
    case 'flowrun.list': {
      const workflowId = str(args, 'workflowId')?.trim();
      const status = str(args, 'status')?.trim();
      const runs = createWorkflowRunRepository(deps.db).listRuns({
        ...(workflowId ? { workflowId } : {}),
        ...(status ? { status: status as never } : {}),
        limit: clampInt(num(args, 'limit'), 20, 1, 50),
      });
      const items = runs.map((run) => ({
        id: run.id,
        workflowId: run.workflowId,
        version: run.version,
        trigger: run.trigger,
        status: run.status,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        createdAt: run.createdAt,
        hasError: Boolean(run.error),
      }));
      return ok(commandId, { items, total: items.length }, 'list');
    }
    default:
      return null;
  }
}
