import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setDataRootForTest } from '@wbfm/config';
import {
  createConversationRepository,
  createDocumentRepository,
  createKnowledgeRepository,
} from '@wbfm/database';
import { createOpsRuntime } from '../../../execute';
import { cleanupTempState, createTempDir, seed, type PreviewData } from './fixtures';

afterEach(cleanupTempState);

describe('v7.61 Ops 日常代办：知识库与文档', () => {
  it('knowledge.update / document.list / document.reparse / document.delete 全链路', async () => {
    const ctx = seed();
    const dataRoot = createTempDir();
    setDataRootForTest(dataRoot);
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-docs' };
      const kbArgs = { knowledgeBaseId: ctx.kb.id, name: '新资料库', description: '更新说明', chunkSize: 600 };
      const kbPreview = await runtime.preview({ commandId: 'knowledge.update', args: kbArgs }, context);
      expect(kbPreview.ok).toBe(true);
      expect((kbPreview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'name', before: '资料库', after: '新资料库' }),
          expect.objectContaining({ field: 'chunkSize', after: 600 }),
        ]),
      );
      const kbExecuted = await runtime.executeWrite(
        { commandId: 'knowledge.update', args: kbArgs, confirmToken: (kbPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(kbExecuted.ok).toBe(true);
      expect(createKnowledgeRepository(ctx.db).findById(ctx.kb.id)).toMatchObject({
        name: '新资料库',
        description: '更新说明',
      });

      const listed = await runtime.execute('document.list', { knowledgeBaseId: ctx.kb.id }, context);
      expect(listed.ok).toBe(true);
      expect((listed.data as { items: Array<{ id: string; filename: string }> }).items).toEqual([
        expect.objectContaining({ id: ctx.doc.id, filename: '手册.md' }),
      ]);
      const searched = await runtime.execute('document.list', { knowledgeBaseId: ctx.kb.id, q: '不存在' }, context);
      expect((searched.data as { items: unknown[] }).items).toHaveLength(0);

      mkdirSync(join(dataRoot, 'documents'), { recursive: true });
      writeFileSync(join(dataRoot, 'documents', `${ctx.doc.id}.bin`), '这是一份测试文档');
      const reparsePreview = await runtime.preview({ commandId: 'document.reparse', args: { documentId: ctx.doc.id } }, context);
      expect(reparsePreview.ok).toBe(true);
      const reparseExecuted = await runtime.executeWrite(
        { commandId: 'document.reparse', args: { documentId: ctx.doc.id }, confirmToken: (reparsePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(reparseExecuted.ok).toBe(true);
      expect(reparseExecuted.data).toMatchObject({ documentId: ctx.doc.id, queued: true });

      const deletePreview = await runtime.preview({ commandId: 'document.delete', args: { documentId: ctx.doc.id } }, context);
      expect(deletePreview.ok).toBe(true);
      const deleteExecuted = await runtime.executeWrite(
        { commandId: 'document.delete', args: { documentId: ctx.doc.id }, confirmToken: (deletePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(deleteExecuted.ok).toBe(true);
      expect(createDocumentRepository(ctx.db).findById(ctx.doc.id)).toBeNull();

      const missingDoc = await runtime.preview({ commandId: 'document.delete', args: { documentId: ctx.doc.id } }, context);
      expect(missingDoc.ok).toBe(false);
      expect(missingDoc.reason).toBe('document_not_found');
    } finally {
      ctx.db.close();
    }
  });
});

describe('v7.61 Ops 日常代办：会话', () => {
  it('会话列表/搜索/重命名/归属项目/归档与恢复', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-conversation' };
      const listed = await runtime.execute('conversation.list', { assistantId: ctx.assistant.id }, context);
      expect(listed.ok).toBe(true);
      expect((listed.data as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual(
        expect.arrayContaining([ctx.conversation.id, ctx.petConversation.id]),
      );
      const searched = await runtime.execute('conversation.search', { query: '周报' }, context);
      expect((searched.data as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual([ctx.conversation.id]);
      const emptyQuery = await runtime.execute('conversation.search', { query: '   ' }, context);
      expect(emptyQuery.ok).toBe(false);
      expect(emptyQuery.reason).toBe('invalid_args');

      const renameArgs = { conversationId: ctx.conversation.id, title: '周报终稿' };
      const renamePreview = await runtime.preview({ commandId: 'conversation.rename', args: renameArgs }, context);
      expect(renamePreview.ok).toBe(true);
      const renamed = await runtime.executeWrite(
        { commandId: 'conversation.rename', args: renameArgs, confirmToken: (renamePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(renamed.ok).toBe(true);
      expect(createConversationRepository(ctx.db).findById(ctx.conversation.id)?.title).toBe('周报终稿');

      const assignArgs = { conversationId: ctx.conversation.id, projectId: ctx.project.id };
      const assignPreview = await runtime.preview({ commandId: 'conversation.assign-project', args: assignArgs }, context);
      expect(assignPreview.ok).toBe(true);
      const assigned = await runtime.executeWrite(
        { commandId: 'conversation.assign-project', args: assignArgs, confirmToken: (assignPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(assigned.ok).toBe(true);
      expect(createConversationRepository(ctx.db).findById(ctx.conversation.id)?.projectId).toBe(ctx.project.id);

      const petAssign = await runtime.preview(
        { commandId: 'conversation.assign-project', args: { conversationId: ctx.petConversation.id, projectId: ctx.project.id } },
        context,
      );
      expect(petAssign.ok).toBe(false);
      expect(String(petAssign.reason)).toContain('私聊会话不能归属项目');

      const archiveArgs = { conversationId: ctx.conversation.id, archived: true };
      const archivePreview = await runtime.preview({ commandId: 'conversation.archive', args: archiveArgs }, context);
      expect(archivePreview.ok).toBe(true);
      const archived = await runtime.executeWrite(
        { commandId: 'conversation.archive', args: archiveArgs, confirmToken: (archivePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(archived.ok).toBe(true);
      expect(createConversationRepository(ctx.db).findById(ctx.conversation.id)?.archivedAt).toBeTruthy();
      const hidden = await runtime.execute('conversation.list', { assistantId: ctx.assistant.id }, context);
      expect((hidden.data as { items: Array<{ id: string }> }).items.map((item) => item.id)).not.toContain(ctx.conversation.id);
      const withArchived = await runtime.execute(
        'conversation.list',
        { assistantId: ctx.assistant.id, includeArchived: true },
        context,
      );
      expect((withArchived.data as { items: Array<{ id: string }> }).items.map((item) => item.id)).toContain(ctx.conversation.id);

      const unarchiveArgs = { conversationId: ctx.conversation.id, archived: false };
      const unarchivePreview = await runtime.preview({ commandId: 'conversation.archive', args: unarchiveArgs }, context);
      expect(unarchivePreview.ok).toBe(true);
      const unarchived = await runtime.executeWrite(
        { commandId: 'conversation.archive', args: unarchiveArgs, confirmToken: (unarchivePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(unarchived.ok).toBe(true);
      expect(createConversationRepository(ctx.db).findById(ctx.conversation.id)?.archivedAt).toBeNull();
    } finally {
      ctx.db.close();
    }
  });
});
