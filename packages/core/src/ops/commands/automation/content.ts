import { createDocumentRepository, createKnowledgeRepository } from '@wbfm/database';
import { knowledgeBaseUpdateSchema } from '@wbfm/shared/schemas';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import { createDocumentService } from '../../../services/knowledge/document-service';
import { createKnowledgeService } from '../../../services/knowledge/knowledge-service';
import type { ServiceDeps } from '../../../services/base/deps';
import { diffFields, fail, fromError, num, parseWith, str, type Args } from './shared';

/** v7.61：knowledge.update / document.reparse / document.delete（复用知识库与文档服务） */

const KB_NOT_FOUND = ['先调用 wbfm_explain 并传 commandId="knowledge.list" 获取知识库 id'];
const DOC_NOT_FOUND = ['先调用 wbfm_explain 并传 commandId="document.list" 获取文档 id'];

function buildKbPatch(args: Args) {
  const patch: Record<string, unknown> = {};
  if (str(args, 'name') !== undefined) patch.name = str(args, 'name');
  if (str(args, 'description') !== undefined) patch.description = str(args, 'description');
  if (num(args, 'chunkSize') !== undefined) patch.chunkSize = num(args, 'chunkSize');
  if (num(args, 'chunkOverlap') !== undefined) patch.chunkOverlap = num(args, 'chunkOverlap');
  return parseWith(knowledgeBaseUpdateSchema, patch);
}

export function previewKnowledgeUpdate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const knowledgeBaseId = str(args, 'knowledgeBaseId') ?? '';
    const existing = createKnowledgeRepository(deps.db).findById(knowledgeBaseId);
    if (!existing) return fail(commandId, 'knowledge_base_not_found', KB_NOT_FOUND);
    const patch = buildKbPatch(args) as Record<string, unknown>;
    const before: Record<string, unknown> = {
      name: existing.name,
      description: existing.description,
      chunkSize: existing.chunkSize,
      chunkOverlap: existing.chunkOverlap,
    };
    const changes = diffFields(before, { ...before, ...patch }, Object.keys(patch));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'knowledge_base',
        targetId: knowledgeBaseId,
        summary: changes.length > 0 ? `将更新知识库「${existing.name}」的 ${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runKnowledgeUpdate(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const knowledgeBaseId = str(args, 'knowledgeBaseId') ?? '';
    const patch = buildKbPatch(args);
    const knowledgeBase = createKnowledgeService(deps).update(knowledgeBaseId, patch);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        knowledgeBase,
        actions: [
          { kind: 'open-ui', label: '打开知识库', target: `/knowledge/${knowledgeBase.id}` },
          { kind: 'view-audit', label: '查看审计' },
        ],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewDocumentReparse(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const documentId = str(args, 'documentId') ?? '';
  const doc = createDocumentRepository(deps.db).findById(documentId);
  if (!doc) return fail(commandId, 'document_not_found', DOC_NOT_FOUND);
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'reparse',
      entity: 'document',
      targetId: documentId,
      summary: `将在后台重建文档「${doc.filename}」的结构/分块/索引（失败保留旧索引）`,
      effects: { knowledgeBaseId: doc.knowledgeBaseId, filename: doc.filename, status: doc.status, chunkCount: doc.chunkCount },
      risk: 'write',
    },
  };
}

export function runDocumentReparse(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const documentId = str(args, 'documentId') ?? '';
    const result = createDocumentService(deps).reparse(documentId);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { documentId, queued: result.queued, actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function previewDocumentDelete(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const documentId = str(args, 'documentId') ?? '';
  const doc = createDocumentRepository(deps.db).findById(documentId);
  if (!doc) return fail(commandId, 'document_not_found', DOC_NOT_FOUND);
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      action: 'remove',
      entity: 'document',
      targetId: documentId,
      summary: `将删除文档「${doc.filename}」及其分块索引与向量（不可恢复；不删除知识库本身）`,
      effects: { knowledgeBaseId: doc.knowledgeBaseId, filename: doc.filename, chunkCount: doc.chunkCount, byteSize: doc.byteSize },
      risk: 'write',
    },
  };
}

export function runDocumentDelete(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const documentId = str(args, 'documentId') ?? '';
    createDocumentService(deps).delete(documentId);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: { documentId, deleted: true, actions: [{ kind: 'view-audit', label: '查看审计' }] },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
