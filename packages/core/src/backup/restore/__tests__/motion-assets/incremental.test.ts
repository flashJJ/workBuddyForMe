import { describe, expect, it } from 'vitest';
import type { BackupManifest } from '@wbfm/shared/backup';
import {
  eventsTotal,
  filterEventsFiles,
} from '../../../portability/export/incremental-filter';
import { motionEntry } from './fixtures';

function eventsManifest(): NonNullable<BackupManifest['tracks']['events']> {
  return { files: 'events.json', scheduleCount: 0, usageCount: 0, assistantCount: 0 };
}

describe('motionAssets 增量过滤', () => {
  it('按 createdAt 保留新行，重算文件与 manifest 计数并计入 eventsTotal', () => {
    const files = {
      'motionAssets.json': JSON.stringify([
        motionEntry({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }),
        motionEntry({ id: 'new', createdAt: '2026-02-01T00:00:00.000Z' }),
      ]),
    };
    const manifest = eventsManifest();
    filterEventsFiles(files, manifest, '2026-01-15T00:00:00.000Z');

    const kept = JSON.parse(files['motionAssets.json']!) as Array<{ id: string }>;
    expect(kept.map((row) => row.id)).toEqual(['new']);
    expect(manifest.motionAssetCount).toBe(1);
    expect(eventsTotal(manifest)).toBe(1);
  });

  it('旧 SQLite UTC createdAt 与 ISO since 按时间戳比较，不漏掉同日新行', () => {
    const files = {
      'motionAssets.json': JSON.stringify([
        motionEntry({ id: 'same-day', createdAt: '2026-01-15 10:30:00' }),
      ]),
    };
    const manifest = eventsManifest();
    filterEventsFiles(files, manifest, '2026-01-15T10:00:00Z');
    expect(JSON.parse(files['motionAssets.json']!)).toHaveLength(1);
    expect(manifest.motionAssetCount).toBe(1);
  });

  it('文件缺失不创建；坏 JSON 保留原文，避免过滤阶段吞掉归档损坏', () => {
    const missing: Record<string, string> = {};
    const manifest = eventsManifest();
    filterEventsFiles(missing, manifest, '2026-01-15T00:00:00.000Z');
    expect(missing['motionAssets.json']).toBeUndefined();
    expect(manifest.motionAssetCount).toBeUndefined();

    const files = { 'motionAssets.json': '{broken' };
    filterEventsFiles(files, manifest, '2026-01-15T00:00:00.000Z');
    expect(files['motionAssets.json']).toBe('{broken');
    expect(manifest.motionAssetCount).toBeUndefined();
  });
});
