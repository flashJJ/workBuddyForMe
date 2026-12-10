import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';
import tar from 'tar-stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMeetingRepository,
  createMeetingTurnRuntimeRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { exportBackup } from './export';
import { createWebCipher } from '../../secrets/cipher';

async function tarText(gz: Buffer): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    const gunzip = zlib.createGunzip();
    const extract = tar.extract();
    const files: Record<string, string> = {};
    extract.on('entry', (header, stream, next) => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: unknown) => chunks.push(chunk as Buffer));
      stream.on('end', () => {
        files[header.name] = Buffer.concat(chunks).toString('utf8');
        next();
      });
      stream.on('error', reject);
    });
    extract.on('finish', () => resolve(files));
    gunzip.on('error', reject);
    gunzip.pipe(extract);
    gunzip.end(gz);
  });
}

describe('v7.2 会议运行态备份边界', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-bak-runtime-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('请求/turn 运行态不进入 events 备份，会议主体仍保留', async () => {
    const meeting = createMeetingRepository(db).create({
      topic: '运行态', memberIds: [], mode: 'manual', modelId: null,
    });
    const runtime = createMeetingTurnRuntimeRepository(db);
    runtime.createRequest({
      meetingId: meeting.id, clientRequestId: 'secret-request', requestHash: 'hash',
    });
    runtime.createTurn({
      id: 'turn-runtime', meetingId: meeting.id, revision: 1, requestKey: 'secret-request',
    });

    const { archive } = await exportBackup(
      { db, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    const files = await tarText(archive);
    const allText = Object.values(files).join('\n');
    expect(files['meetings.json']).toContain(meeting.id);
    expect(allText).not.toContain('meeting_turn_requests');
    expect(allText).not.toContain('secret-request');
    expect(allText).not.toContain('turn-runtime');
  });
});
