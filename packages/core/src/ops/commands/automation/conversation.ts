import { createConversationRepository, createProjectRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { conversationUpdateSchema } from '@wbfm/shared/schemas';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import { createConversationService } from '../../../services/assistant/conversation-service';
import type { ServiceDeps } from '../../../services/base/deps';
import { diffFields, fail, fromError, parseWith, str, type Args } from './shared';

/** v7.61：conversation.rename / assign-project / archive（复用会话服务校验；不提供删除） */

const CONV_NOT_FOUND = ['先调用 wbfm_explain 并传 commandId="conversation.list" 获取会话 id'];

function conversationView(conversation: {
  id: string;
  assistantId: string;
  title: string;
  kind?: 'work' | 'pet' | 'ops';
  projectId?: string | null;
  pinned?: boolean;
  archivedAt?: string | null;
}) {
  return {
    id: conversation.id,
    assistantId: conversation.assistantId,
    title: conversation.title,
    kind: conversation.kind ?? 'work',
    projectId: conversation.projectId ?? null,
    pinned: Boolean(conversation.pinned),
    archivedAt: conversation.archivedAt ?? null,
  };
}

function findConversation(deps: ServiceDeps, conversationId: string) {
  return createConversationRepository(deps.db).findById(conversationId);
}

export function previewConversationRename(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const conversationId = str(args, 'conversationId') ?? '';
    const existing = findConversation(deps, conversationId);
    if (!existing) return fail(commandId, 'conversation_not_found', CONV_NOT_FOUND);
    const input = parseWith(conversationUpdateSchema, { title: str(args, 'title') ?? '' });
    const changes = diffFields({ title: existing.title }, { title: input.title }, ['title']);
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'conversation',
        targetId: conversationId,
        summary: changes.length > 0 ? `将重命名会话「${existing.title}」为「${input.title}」` : '标题未变化（执行将不修改任何内容）',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runConversationRename(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const conversationId = str(args, 'conversationId') ?? '';
    const input = parseWith(conversationUpdateSchema, { title: str(args, 'title') ?? '' });
    const renamed = createConversationService(deps).rename(conversationId, input.title!);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { conversation: conversationView(renamed), actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewConversationAssignProject(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const conversationId = str(args, 'conversationId') ?? '';
    const existing = findConversation(deps, conversationId);
    if (!existing) return fail(commandId, 'conversation_not_found', CONV_NOT_FOUND);
    const raw = (str(args, 'projectId') ?? '').trim();
    const projectId = raw === '' ? null : raw;
    if (projectId) {
      if (existing.kind === 'pet') throw ApiError.validation('私聊会话不能归属项目');
      if (existing.kind === 'ops') throw ApiError.validation('指挥模式会话不能归属项目');
      if (!createProjectRepository(deps.db).findById(projectId)) {
        throw ApiError.validation(`项目不存在：${projectId}`);
      }
    }
    const changes = diffFields(
      { projectId: existing.projectId ?? null },
      { projectId },
      ['projectId'],
    );
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'conversation',
        targetId: conversationId,
        summary:
          changes.length === 0
            ? '会话所属项目未变化（执行将不修改任何内容）'
            : projectId
              ? `将把会话「${existing.title}」归入项目 ${projectId}`
              : `将把会话「${existing.title}」移出项目`,
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runConversationAssignProject(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const conversationId = str(args, 'conversationId') ?? '';
    const existing = findConversation(deps, conversationId);
    if (!existing) return fail(commandId, 'conversation_not_found', CONV_NOT_FOUND);
    const raw = (str(args, 'projectId') ?? '').trim();
    const projectId = raw === '' ? null : raw;
    if (projectId) {
      if (existing.kind === 'pet') throw ApiError.validation('私聊会话不能归属项目');
      if (existing.kind === 'ops') throw ApiError.validation('指挥模式会话不能归属项目');
      if (!createProjectRepository(deps.db).findById(projectId)) {
        throw ApiError.validation(`项目不存在：${projectId}`);
      }
    }
    const updated = createConversationService(deps).update(conversationId, { projectId });
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        conversation: conversationView(updated),
        changes: diffFields({ projectId: existing.projectId ?? null }, { projectId: updated.projectId ?? null }, ['projectId']),
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewConversationArchive(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const conversationId = str(args, 'conversationId') ?? '';
  const existing = findConversation(deps, conversationId);
  if (!existing) return fail(commandId, 'conversation_not_found', CONV_NOT_FOUND);
  const archived = args.archived !== false;
  const nextArchivedAt = archived ? new Date().toISOString() : null;
  const changed = Boolean(existing.archivedAt) !== archived;
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: archived ? 'archive' : 'unarchive',
      entity: 'conversation',
      targetId: conversationId,
      summary: changed
        ? `将${archived ? '归档' : '取消归档'}会话「${existing.title}」`
        : `会话「${existing.title}」已是目标归档状态（执行将不修改任何内容）`,
      changes: changed
        ? [{ field: 'archivedAt', before: existing.archivedAt ?? null, after: nextArchivedAt }]
        : [],
      risk: 'write',
    },
  };
}

export function runConversationArchive(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const conversationId = str(args, 'conversationId') ?? '';
    const archived = args.archived !== false;
    const archivedAt = archived ? new Date().toISOString() : null;
    const updated = createConversationService(deps).update(conversationId, { archivedAt });
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        conversation: conversationView(updated),
        archived,
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
