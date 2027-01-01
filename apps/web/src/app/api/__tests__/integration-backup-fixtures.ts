/** API 级集成测试夹具：请求构造、响应解包与备份源数据种子（守 300 行门禁外提） */
import {
  createChunkRepository,
  createDocumentRepository,
  createMessageRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import type { ServiceContainer } from '@/lib/server/container';
import { POST as createConversation } from '../conversations/route';
import { POST as createKnowledgeBase } from '../knowledge-bases/route';
import { POST as createProject } from '../projects/route';

export const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://x/api', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export const params = (id: string) => ({ params: Promise.resolve({ id }) });

export function uploadRequest(
  archive: Buffer,
  options: { tracks?: readonly string[]; password?: string } = {},
): Request {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(archive)], 'backup.tar.gz'));
  if (options.tracks) form.append('tracks', JSON.stringify(options.tracks));
  if (options.password) form.append('password', options.password);
  return new Request('http://x/api/backup/upload', { method: 'POST', body: form });
}

export async function payload<T>(response: Response): Promise<T> {
  return ((await response.json()) as { data: T }).data;
}

export async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

export interface SeededBackupSource {
  projectId: string;
  conversationId: string;
  knowledgeBaseId: string;
}

/** 在源容器里经真实路由播种项目/会话/消息/知识库/文档/分片，供导出恢复往返验证 */
export async function seedBackupSource(
  db: DatabaseInstance,
  services: ServiceContainer,
): Promise<SeededBackupSource> {
  const assistantId = services.assistants.list()[0]!.id;
  const project = await payload<{ id: string }>(
    await createProject(jsonRequest({ name: '备份验证项目', instructions: '恢复后仍存在的项目约定' })),
  );
  const conversation = await payload<{ id: string }>(
    await createConversation(
      jsonRequest({ assistantId, title: '备份验证会话', projectId: project.id }),
    ),
  );
  const messages = createMessageRepository(db);
  messages.add({
    conversationId: conversation.id,
    role: 'user',
    content: '恢复后应保留的问题',
    status: 'completed',
  });
  messages.add({
    conversationId: conversation.id,
    role: 'assistant',
    content: '恢复后应保留的回答',
    status: 'completed',
  });
  const kb = await payload<{ id: string }>(
    await createKnowledgeBase(jsonRequest({ name: '备份验证知识库', description: '恢复后仍可读' })),
  );
  const docRepo = createDocumentRepository(db);
  const doc = docRepo.create({
    knowledgeBaseId: kb.id,
    filename: 'guide.md',
    fileType: 'md',
    byteSize: 24,
    contentHash: 'backup-guide-hash',
    source: 'upload',
  });
  createChunkRepository(db).bulkInsert(doc.id, [
    { ordinal: 0, content: '备份恢复分片内容', charStart: 0, charEnd: 8, pageNo: 1, paragraphNo: 1 },
  ]);
  docRepo.setStatus(doc.id, 'indexed', { chunkCount: 1, indexedAt: '2026-01-02T00:00:00.000Z' });
  return { projectId: project.id, conversationId: conversation.id, knowledgeBaseId: kb.id };
}
