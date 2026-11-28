import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository, type DatabaseInstance } from '@wbfm/database';
import { setDataRootForTest, resetDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../../secrets/cipher';
import { ensureSeedData } from '../../../services/base/seed';
import { exportBackup } from '../../export/export';
import {
  filterEventsFiles,
  type EventsTrackManifest,
} from '../../../backup/portability/export/incremental-filter';
import { precheckBackup, restoreBackup } from '../restore';
import { readSelfTrackPayload, restoreSelfTrack } from '../tracks/self';

const KEY = 'vrm:builtin:xuetuan';

describe('v5.11 备份恢复（events 轨：她的自我）', () => {
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v511-backup-'));
    setDataRootForTest(tempRoot);
    srcDb = createDatabase(':memory:');
    dstDb = createDatabase(':memory:');
  });

  afterEach(() => {
    srcDb.close();
    dstDb.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  function seedSelf(db: DatabaseInstance): void {
    ensureSeedData(db);
    const repo = createSelfRepository(db);
    repo.profile.ensure({ selfKey: KEY, displayName: '雪团' });
    repo.memories.add({
      selfKey: KEY,
      kind: 'experience',
      content: '我陪他跑过一次自测。',
      importance: 0.8,
      source: 'extract',
    });
    repo.desires.add({
      selfKey: KEY,
      kind: 'care',
      content: '想知道他昨晚睡够没有。',
      intensity: 0.7,
      source: 'extract',
      expiresAt: null,
    });
    repo.reflections.add({
      selfKey: KEY,
      kind: 'daily',
      summary: '这周一起做了自测。',
      narrativeAfter: '我是雪团。',
      narrativeVersion: 2,
      memoryCount: 1,
    });
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'initiative',
      key: 'initiative:test',
      statement: '在他空闲时开口。',
      confidence: 0.6,
    });
    repo.dates.add({
      selfKey: KEY,
      kind: 'birthday',
      title: '她的生日',
      month: 12,
      day: 1,
      year: 2024,
      leadDays: 1,
    });
    repo.events.record({
      selfKey: KEY,
      actor: 'self',
      action: 'memory.extract',
      summary: '审计流水不入档',
    });
  }

  it('全链路 roundtrip：导出计数/manifest/precheck/恢复一致，重复恢复幂等', async () => {
    seedSelf(srcDb);
    const { archive, manifest } = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'] },
    );
    expect(manifest.tracks.events?.selfProfileCount).toBe(1);
    expect(manifest.tracks.events?.selfMemoryCount).toBe(1);
    expect(manifest.tracks.events?.selfDesireCount).toBe(1);
    expect(manifest.tracks.events?.selfReflectionCount).toBe(1);
    expect(manifest.tracks.events?.selfStrategyCount).toBe(1);
    expect(manifest.tracks.events?.selfDateCount).toBe(1);

    const pre = await precheckBackup(archive);
    expect(pre.tracks.selfProfiles).toBe(1);
    expect(pre.tracks.selfMemories).toBe(1);
    expect(pre.tracks.selfDates).toBe(1);
    expect(pre.warnings.some((item) => item.includes('她的自我'))).toBe(true);

    const result = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(result.warnings.some((item) => item.includes('她的自我'))).toBe(true);
    // 恢复结果单列自我条数（1 档案 + 1 记忆 + 1 心愿 + 1 反思 + 1 策略 + 1 日期）
    expect(result.imported.self).toBe(6);
    // 自我并入 events 轨核对口径：写入 + 跳过必须等于声明（种子提醒也会计入声明）
    const eventsDeclared = result.verification.declared.find((row) => row.track === 'events');
    expect(result.verification.written.events + result.verification.skipped.events).toBe(
      eventsDeclared?.entries,
    );
    const repo = createSelfRepository(dstDb);
    expect(repo.profile.find(KEY)?.displayName).toBe('雪团');
    expect(repo.memories.list(KEY).map((row) => row.content)).toEqual(['我陪他跑过一次自测。']);
    expect(repo.desires.list(KEY).map((row) => row.content)).toEqual(['想知道他昨晚睡够没有。']);
    expect(repo.reflections.list(KEY)).toHaveLength(1);
    expect(repo.strategies.list(KEY).map((row) => row.statement)).toEqual(['在他空闲时开口。']);
    expect(repo.dates.list(KEY).map((row) => row.title)).toEqual(['她的生日']);
    // 审计流水不入档：目标库没有任何自我审计
    expect(repo.events.list(KEY, 50)).toHaveLength(0);

    // 幂等：二次恢复不新增不覆盖
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(repo.memories.list(KEY)).toHaveLength(1);
    expect(repo.dates.list(KEY)).toHaveLength(1);
  });

  it('档案按 self_key 幂等：本机已有档案不覆盖', () => {
    ensureSeedData(dstDb);
    const repo = createSelfRepository(dstDb);
    repo.profile.ensure({ selfKey: KEY, displayName: '本机的她' });
    const counts = restoreSelfTrack(dstDb, {
      selves: [
        {
          selfKey: KEY,
          displayName: '备份里的她',
          narrative: '',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      memories: [],
      desires: [],
      reflections: [],
      strategies: [],
      dates: [],
    });
    expect(counts.profiles).toEqual({ imported: 0, skipped: 1 });
    expect(repo.profile.find(KEY)?.displayName).toBe('本机的她');
  });

  it('非法行跳过，合法行照常导入', () => {
    ensureSeedData(dstDb);
    const counts = restoreSelfTrack(dstDb, {
      selves: [],
      memories: [
        { id: '1', selfKey: KEY, kind: 'experience', content: '合法', source: 'extract', createdAt: 't', updatedAt: 't' },
        { id: 'x', selfKey: KEY, kind: 'experience', content: '非法 id', source: 'extract', createdAt: 't', updatedAt: 't' },
        { id: '2', selfKey: KEY, kind: 'experience', content: '', source: 'extract', createdAt: 't', updatedAt: 't' },
      ],
      desires: [],
      reflections: [],
      strategies: [],
      dates: [{ id: '3', selfKey: KEY, title: '生日', month: 13, day: 1, createdAt: 't', updatedAt: 't' }],
    });
    expect(counts.memories).toEqual({ imported: 1, skipped: 2 });
    expect(counts.dates).toEqual({ imported: 0, skipped: 1 });
  });

  it('损坏 JSON 抛归档级校验错误', () => {
    expect(() => readSelfTrackPayload(Buffer.from('not-json'))).toThrow(/self\.json/);
    expect(() => readSelfTrackPayload(Buffer.from('[]'))).toThrow(/self\.json/);
  });

  it('增量：只保留 since 之后新建的自我行，并重算计数', () => {
    const files: Record<string, string> = {
      'self.json': JSON.stringify({
        selves: [{ updatedAt: '2026-01-01T00:00:00.000Z' }],
        memories: [
          { createdAt: '2026-01-02T00:00:00.000Z' },
          { createdAt: '2025-12-01T00:00:00.000Z' },
        ],
        desires: [],
        reflections: [],
        strategies: [],
        dates: [],
      }),
    };
    const manifest: EventsTrackManifest = {
      files: 'events.json',
      scheduleCount: 0,
      usageCount: 0,
      assistantCount: 0,
    };
    filterEventsFiles(files, manifest, '2026-01-01T12:00:00.000Z');
    const parsed = JSON.parse(files['self.json']!) as {
      selves: unknown[];
      memories: unknown[];
    };
    expect(parsed.selves).toHaveLength(0);
    expect(parsed.memories).toHaveLength(1);
    expect(manifest.selfMemoryCount).toBe(1);
  });
});
