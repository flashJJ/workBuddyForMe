import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDatabase,
  createKnowledgeRepository,
  createMeetingKnowledgeGrantRepo,
  createMeetingRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { describe, expect, it } from 'vitest';
import { restoreMeetingKnowledgeGrants } from '../tracks/meeting-memory/restore-knowledge';
import { readV19TrackPayloads, restoreV19TrackData } from '../tracks/restore-meetings';
import { extractArchiveFull } from '../restore-archive';
import { stripRuntimeSourceAvailability } from '../../export/export-events-track';
import { exportBackup } from '../../export/export';
import { precheckBackup, restoreBackup } from '../restore';
import { eventsTotal } from '../../portability/export/incremental-filter';
import { createWebCipher } from '../../../secrets/cipher';
import { ensureSeedData } from '../../../services/base/seed';

describe('meeting knowledge backup restore', () => {
  it('只恢复存在的会议授权，非法/悬空记录跳过', () => {
    const db = createDatabase();
    createKnowledgeRepository(db).create({ id: 'kb1', name: '库1', chunkSize: 500, chunkOverlap: 80 });
    const meetings = createMeetingRepository(db);
    meetings.create({ id: 'm1', topic: 't', memberIds: ['a', 'b'], mode: 'manual', modelId: null });
    const result = restoreMeetingKnowledgeGrants(db, [
      { meetingId: 'm1', enabled: true, knowledgeBaseId: 'kb1', grantVersion: 2 },
      { meetingId: 'ghost', enabled: true, knowledgeBaseId: 'kb1', grantVersion: 1 },
      { meetingId: 'm1', enabled: true, knowledgeBaseId: 'kb-missing', grantVersion: 4 },
      { meetingId: 'm1', enabled: true, knowledgeBaseId: null, grantVersion: 3,
        extra: 'not-allowed' },
    ]);
    expect(result).toEqual({ imported: 1, skipped: 3 });
    expect(createMeetingKnowledgeGrantRepo(db).get('m1')).toMatchObject({
      enabled: true, knowledgeBaseId: 'kb1', grantVersion: 2,
    });
    db.close();
  });

  it('备份导出剥离运行时 available，不修改原消息对象或持久化引用', () => {
    const messages = [{ id: 'm1', knowledgeRefs: [{ kind: 'knowledge', documentId: 'd1',
      documentName: '资料', grantVersion: 1, available: false }] }];
    const exported = stripRuntimeSourceAvailability(messages);
    expect(JSON.stringify(exported)).not.toContain('available');
    expect(messages[0]!.knowledgeRefs[0]!.available).toBe(false);
  });

  it('全量后新增的知识消息与撤权可经增量恢复到已有会议，重复恢复不复制', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v73-knowledge-incremental-'));
    setDataRootForTest(root);
    const src = createDatabase(':memory:');
    const dstPath = join(root, 'dst.sqlite');
    let dst: DatabaseInstance | null = null;
    try {
      ensureSeedData(src);
      createKnowledgeRepository(src).create({ id: 'kb1', name: '制度库',
        chunkSize: 500, chunkOverlap: 80 });
      const meetings = createMeetingRepository(src);
      meetings.create({ id: 'm1', topic: '增量知识', memberIds: ['builtin-general'],
        mode: 'manual', modelId: null });
      meetings.appendMessage({ meetingId: 'm1', speakerKind: 'user', speakerId: null,
        speakerName: '用户', content: '开始' });
      const grants = createMeetingKnowledgeGrantRepo(src);
      grants.upsertRestored({ meetingId: 'm1', enabled: true, knowledgeBaseId: 'kb1',
        grantVersion: 1, updatedAt: '2026-12-10T00:00:00.000Z' });
      const cipher = createWebCipher();
      const full = await exportBackup({ db: src, cipher }, { tracks: ['events', 'knowledge'] });
      dst = createDatabase(dstPath);
      ensureSeedData(dst);
      await restoreBackup({ db: dst, cipher }, full.archive);
      expect(createMeetingRepository(dst).listMessages('m1')).toHaveLength(1);

      const refs = [{ kind: 'knowledge' as const, documentId: 'd1', documentName: '制度.pdf',
        grantVersion: 1, turnId: 'turn-1' }];
      meetings.appendMessage({ meetingId: 'm1', speakerKind: 'assistant', speakerId: 'builtin-general',
        speakerName: '通用助手', content: '依据制度回答', knowledgeRefs: refs });
      expect(grants.update('m1', { enabled: false, knowledgeBaseId: null, expectedVersion: 1 })?.changed)
        .toBe(true);
      const incremental = await exportBackup({ db: src, cipher },
        { tracks: ['events', 'knowledge'], mode: 'incremental' });
      const pre = await precheckBackup(incremental.archive);
      expect(pre.tracks.meetingMessages).toBe(1);
      expect(pre.tracks.meetingKnowledgeGrants).toBe(1);
      expect(eventsTotal(incremental.manifest.tracks.events!))
        .toBeGreaterThanOrEqual(pre.tracks.meetingMessages + 1);
      const progress: number[] = [];

      await restoreBackup({ db: dst, cipher }, incremental.archive, {
        onProgress: (event) => { if (event.track === 'events') progress.push(event.processed); },
      });
      expect(progress.at(-1)).toBe(eventsTotal(incremental.manifest.tracks.events!));
      const restoredMessages = createMeetingRepository(dst).listMessages('m1');
      expect(restoredMessages).toHaveLength(2);
      expect(restoredMessages[1]).toMatchObject({ content: '依据制度回答', knowledgeRefs: refs });
      expect(createMeetingKnowledgeGrantRepo(dst).get('m1')).toMatchObject({
        enabled: false, knowledgeBaseId: null, grantVersion: 2,
      });
      const extracted = await extractArchiveFull(incremental.archive);
      const replay = restoreV19TrackData(dst, readV19TrackPayloads(extracted.files));
      expect(replay.meetingMessages).toEqual({ imported: 0, skipped: 1 });
      expect(createMeetingRepository(dst).listMessages('m1')).toHaveLength(2);
    } finally {
      dst?.close();
      src.close();
      resetDataRootForTest();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
