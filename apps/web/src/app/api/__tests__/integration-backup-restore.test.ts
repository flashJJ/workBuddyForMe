import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createMessageRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import {
  __buildContainerForTest,
  __setContainerForTest,
  type ServiceContainer,
} from '@/lib/server/container';
import { POST as exportBackup } from '../backup/export/route';
import { POST as precheckBackup } from '../backup/precheck/route';
import { POST as restoreBackup } from '../backup/restore/route';
import { GET as listConversations, POST as createConversation } from '../conversations/route';
import { GET as getConversation } from '../conversations/[id]/route';
import { GET as listMessages } from '../conversations/[id]/messages/route';
import { GET as listKnowledgeBases } from '../knowledge-bases/route';
import { GET as getKnowledgeBase } from '../knowledge-bases/[id]/route';
import { GET as listDocuments } from '../knowledge-bases/[id]/documents/route';
import { GET as listProjects } from '../projects/route';
import {
  errorCode,
  jsonRequest,
  params,
  payload,
  seedBackupSource,
  uploadRequest,
} from './integration-backup-fixtures';

/**
 * ENG-04 API 级集成：导出 → 预检 → 恢复到全新容器 → 经业务 API 读回。
 * 走完整「路由守卫 → 容器服务 → 备份链 → 内存库/数据根」链路，覆盖明文/加密与错误口令零写入。
 *
 * 隔离说明：本文件调用备份导出/上传路由会在 os.tmpdir() 下创建 `wbfm-backup-export-*` /
 * `wbfm-restore-upload-*` 临时目录；既有备份路由测试会扫描全局临时目录做「无残留」快照断言，
 * vitest 并行执行文件时会被并发目录误伤。因此本文件把 TMPDIR/TEMP/TMP 固定到测试私有目录
 * （afterEach 恢复），既隔离并行用例，又能验证路由本身确实清理了自己的临时产物。
 */
const TRACKS = ['conversations', 'knowledge', 'settings'] as const;

describe('API 级集成：备份导出 → 预检 → 恢复全链路', () => {
  let root: string;
  let srcRoot: string;
  let dstRoot: string;
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance | null;
  let srcServices: ServiceContainer;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-int-backup-'));
    srcRoot = join(root, 'src');
    dstRoot = join(root, 'dst');
    mkdirSync(srcRoot, { recursive: true });
    mkdirSync(dstRoot, { recursive: true });
    const privateTmp = join(root, 'tmp');
    mkdirSync(privateTmp, { recursive: true });
    vi.stubEnv('TMPDIR', privateTmp);
    vi.stubEnv('TEMP', privateTmp);
    vi.stubEnv('TMP', privateTmp);
    setDataRootForTest(srcRoot);
    srcDb = createDatabase(':memory:');
    srcServices = __buildContainerForTest(srcDb, createWebCipher());
    dstDb = null;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    __setContainerForTest(null);
    srcDb.close();
    dstDb?.close();
    resetDataRootForTest();
    if (existsSync(root)) rmSync(root, { recursive: true, force: true });
  });

  function switchToDestination(): void {
    setDataRootForTest(dstRoot);
    dstDb = createDatabase(':memory:');
    __buildContainerForTest(dstDb, createWebCipher());
  }

  it('明文全链路：export → precheck（只读）→ restore → 新容器经业务 API 读回项目/会话/知识库', async () => {
    const seeded = await seedBackupSource(srcDb, srcServices);
    const exported = await exportBackup(
      jsonRequest({ tracks: [...TRACKS], mode: 'full' }),
    );
    expect(exported.status).toBe(200);
    expect(exported.headers.get('content-type')).toBe('application/gzip');
    expect(exported.headers.get('x-backup-tracks')).toBe(TRACKS.join(','));
    expect(exported.headers.get('x-backup-kind')).toBe('full');
    expect(exported.headers.get('x-backup-encrypted')).toBeNull();
    expect(exported.headers.get('content-disposition')).toMatch(/\.tar\.gz"/);
    const report = JSON.parse(
      decodeURIComponent(exported.headers.get('x-backup-report')!),
    ) as { tracks: Array<{ track: string }>; totalBytes: number; encrypted: boolean };
    expect(report.encrypted).toBe(false);
    expect(report.totalBytes).toBeGreaterThan(0);
    expect(report.tracks.map((row) => row.track)).toEqual(expect.arrayContaining([...TRACKS]));
    const archive = Buffer.from(await exported.arrayBuffer());
    expect(archive.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));

    switchToDestination();
    const before = await payload<Array<{ title: string }>>(
      await listConversations(new Request('http://x/api/conversations')),
    );
    expect(before.some((c) => c.title === '备份验证会话')).toBe(false);

    const precheckResponse = await precheckBackup(uploadRequest(archive));
    expect(precheckResponse.status).toBe(200);
    const precheck = await payload<{
      compatible: boolean;
      tracks: { conversations: number; knowledgeBases: number; documents: number; projects?: number };
      chain: { kind: string };
    }>(precheckResponse);
    expect(precheck.compatible).toBe(true);
    expect(precheck.chain.kind).toBe('full');
    expect(precheck.tracks.conversations).toBeGreaterThanOrEqual(1);
    expect(precheck.tracks.knowledgeBases).toBeGreaterThanOrEqual(1);
    expect(precheck.tracks.documents).toBeGreaterThanOrEqual(1);
    expect(precheck.tracks.projects ?? 0).toBeGreaterThanOrEqual(1);
    const stillBefore = await payload<Array<{ title: string }>>(
      await listConversations(new Request('http://x/api/conversations')),
    );
    expect(stillBefore.some((c) => c.title === '备份验证会话')).toBe(false);

    const restored = await restoreBackup(uploadRequest(archive, { tracks: [...TRACKS] }));
    expect(restored.status).toBe(200);
    const restoredData = await payload<{
      precheck: { compatible: boolean };
      result: {
        imported: { conversations: number; messages: number; knowledgeBases: number; documents: number };
        verification: { missingAttachments: string[] };
      };
    }>(restored);
    expect(restoredData.precheck.compatible).toBe(true);
    expect(restoredData.result.imported.conversations).toBe(1);
    expect(restoredData.result.imported.messages).toBe(2);
    expect(restoredData.result.imported.knowledgeBases).toBeGreaterThanOrEqual(1);
    expect(restoredData.result.imported.documents).toBeGreaterThanOrEqual(1);
    expect(restoredData.result.verification.missingAttachments).toEqual([]);

    const projects = await payload<Array<{ id: string; name: string }>>(
      await listProjects(new Request('http://x/api/projects')),
    );
    expect(projects.find((p) => p.name === '备份验证项目')?.id).toBe(seeded.projectId);
    const conversation = await payload<{ title: string; projectId: string | null }>(
      await getConversation(new Request('http://x'), params(seeded.conversationId)),
    );
    expect(conversation).toMatchObject({ title: '备份验证会话', projectId: seeded.projectId });
    const messages = await payload<Array<{ content: string }>>(
      await listMessages(new Request('http://x'), params(seeded.conversationId)),
    );
    expect(messages.map((message) => message.content)).toEqual([
      '恢复后应保留的问题',
      '恢复后应保留的回答',
    ]);
    const kb = await payload<{ name: string }>(
      await getKnowledgeBase(new Request('http://x'), params(seeded.knowledgeBaseId)),
    );
    expect(kb.name).toBe('备份验证知识库');
    const kbList = await payload<Array<{ id: string }>>(
      await listKnowledgeBases(new Request('http://x/api/knowledge-bases')),
    );
    expect(kbList.map((item) => item.id)).toContain(seeded.knowledgeBaseId);
    const docs = await payload<Array<{ filename: string }>>(
      await listDocuments(new Request('http://x'), params(seeded.knowledgeBaseId)),
    );
    expect(docs.map((doc) => doc.filename)).toContain('guide.md');
  });

  it('加密链路：export(password) 密文不含明文；precheck 缺密码/错密码 422、正确密码可预检', async () => {
    const assistantId = srcServices.assistants.list()[0]!.id;
    const conversation = await payload<{ id: string }>(
      await createConversation(jsonRequest({ assistantId, title: '机密备份会话' })),
    );
    createMessageRepository(srcDb).add({
      conversationId: conversation.id,
      role: 'user',
      content: '机密备份内容',
      status: 'completed',
    });
    const password = 'backup-pass-2027';
    const exported = await exportBackup(
      jsonRequest({ tracks: ['conversations', 'knowledge'], mode: 'full', password }),
    );
    expect(exported.status).toBe(200);
    expect(exported.headers.get('content-type')).toBe('application/octet-stream');
    expect(exported.headers.get('x-backup-encrypted')).toBe('1');
    expect(exported.headers.get('content-disposition')).toMatch(/\.tar\.gz\.enc"/);
    const sealed = Buffer.from(await exported.arrayBuffer());
    expect(sealed.subarray(0, 9).toString('ascii')).toBe('WBFM-ENC1');
    expect(sealed.includes(Buffer.from('机密备份会话'))).toBe(false);
    expect(sealed.includes(Buffer.from('机密备份内容'))).toBe(false);

    const missing = await precheckBackup(uploadRequest(sealed));
    expect(missing.status).toBe(422);
    expect(await errorCode(missing)).toBe('BACKUP_PASSWORD_REQUIRED');
    const wrong = await precheckBackup(uploadRequest(sealed, { password: 'wrong-pass-2027' }));
    expect(wrong.status).toBe(422);
    expect(await errorCode(wrong)).toBe('BACKUP_PASSWORD_INVALID');

    const ok = await precheckBackup(uploadRequest(sealed, { password }));
    expect(ok.status).toBe(200);
    const precheck = await payload<{ compatible: boolean; tracks: { conversations: number } }>(ok);
    expect(precheck.compatible).toBe(true);
    expect(precheck.tracks.conversations).toBe(1);
  });

  it('加密恢复：错密码 422 且目标库零写入；正确密码恢复后会话/消息可经 API 读回', async () => {
    const assistantId = srcServices.assistants.list()[0]!.id;
    const conversation = await payload<{ id: string }>(
      await createConversation(jsonRequest({ assistantId, title: '加密恢复会话' })),
    );
    createMessageRepository(srcDb).add({
      conversationId: conversation.id,
      role: 'user',
      content: '加密恢复消息',
      status: 'completed',
    });
    const password = 'restore-pass-2027';
    const exported = await exportBackup(
      jsonRequest({ tracks: ['conversations'], mode: 'full', password }),
    );
    const sealed = Buffer.from(await exported.arrayBuffer());

    switchToDestination();
    const wrong = await restoreBackup(
      uploadRequest(sealed, { tracks: ['conversations'], password: 'wrong-pass-2027' }),
    );
    expect(wrong.status).toBe(422);
    expect(await errorCode(wrong)).toBe('BACKUP_PASSWORD_INVALID');
    const afterWrong = await payload<Array<{ title: string }>>(
      await listConversations(new Request('http://x/api/conversations')),
    );
    expect(afterWrong.some((item) => item.title === '加密恢复会话')).toBe(false);

    const restored = await restoreBackup(
      uploadRequest(sealed, { tracks: ['conversations'], password }),
    );
    expect(restored.status).toBe(200);
    const restoredData = await payload<{
      result: { imported: { conversations: number; messages: number } };
    }>(restored);
    expect(restoredData.result.imported).toMatchObject({ conversations: 1, messages: 1 });
    const listed = await payload<Array<{ id: string; title: string }>>(
      await listConversations(new Request('http://x/api/conversations')),
    );
    expect(listed.some((item) => item.id === conversation.id && item.title === '加密恢复会话')).toBe(
      true,
    );
    const messages = await payload<Array<{ content: string }>>(
      await listMessages(new Request('http://x'), params(conversation.id)),
    );
    expect(messages.map((message) => message.content)).toEqual(['加密恢复消息']);
  });
});
