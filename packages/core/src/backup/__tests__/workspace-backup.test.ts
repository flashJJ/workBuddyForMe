/**
 * v5.3：工作区备份回归——新档含 memoryWorkspace.json、旧档缺文件为空、增量按 updatedAt 过滤并可链式恢复。
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../secrets/cipher';
import { createMemoryWorkspaceService } from '../../workspace/memory/workspace-service';
import { exportBackup } from '../export/export';
import { extractArchiveFull } from '../restore/restore-archive';
import { restoreBackup } from '../restore/restore';
import { readProvenancePayloads } from '../restore/tracks/restore-provenance';

const PATH = '/memory/topics/deploy.md';

let db: DatabaseInstance;
let tempRoot: string;

function deps(database: DatabaseInstance) {
  return { db: database, cipher: createWebCipher() };
}

describe('工作区备份与恢复（v5.3）', () => {
  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-workspace-backup-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
    if (existsSync(tempRoot)) rmSync(tempRoot, { recursive: true, force: true });
  });

  it('新备份包含 memoryWorkspace.json，恢复到空库保留节点/版本/复核', async () => {
    const service = createMemoryWorkspaceService(deps(db));
    service.write({ assistantId: 'a1', path: PATH, content: '# 部署 v1', actor: 'agent' });
    service.write({ assistantId: 'a1', path: PATH, content: '# 部署 v2', actor: 'agent' });
    createSettingsRepository(db).setJson('app-settings', {
      memoryWorkspaceAutoApproveT1: false,
      memoryWorkspaceT1ReviewHours: 24,
    });
    service.correctNote({
      assistantId: 'a1',
      path: PATH,
      content: '# 部署 v3',
      evidenceMessageIds: ['m1'],
      confidence: 0.5,
    });

    const { archive, manifest } = await exportBackup(deps(db), { tracks: ['events'] });
    expect(manifest.tracks.events?.workspaceFileCount).toBe(3);
    expect(manifest.tracks.events?.workspaceRevisionCount).toBe(4);
    const extracted = await extractArchiveFull(archive);
    expect(extracted.files.has('memoryWorkspace.json')).toBe(true);

    const target = createDatabase(':memory:');
    try {
      await restoreBackup(deps(target), archive);
      const restored = createMemoryWorkspaceService(deps(target));
      expect(restored.read('a1', PATH)?.content).toBe('# 部署 v2');
      expect(restored.history('a1', PATH).map((item) => item.version)).toEqual([2, 1]);
      expect(restored.listReviews('a1')).toHaveLength(1);
      expect(restored.getStats('a1').workspaceFiles).toBe(3);
    } finally {
      target.close();
    }
  });

  it('旧备份缺 memoryWorkspace.json 时按空工作区读取', () => {
    const payloads = readProvenancePayloads(new Map());
    expect(payloads.workspace).toEqual({
      nodes: [],
      revisions: [],
      links: [],
      reviews: [],
      events: [],
    });
  });

  it('增量只带 since 之后更新的节点，链式恢复后内容为新版本', async () => {
    const service = createMemoryWorkspaceService(deps(db));
    service.write({ assistantId: 'a1', path: PATH, content: '# 部署 v1', actor: 'agent' });
    const full = await exportBackup(deps(db), { tracks: ['events'] });

    await new Promise((resolve) => setTimeout(resolve, 10));
    service.write({ assistantId: 'a1', path: PATH, content: '# 部署 v2', actor: 'agent' });

    const incremental = await exportBackup(deps(db), {
      tracks: ['events'],
      mode: 'incremental',
    });
    expect(incremental.manifest.tracks.events?.workspaceFileCount).toBe(1);
    const extracted = await extractArchiveFull(incremental.archive);
    const payload = JSON.parse(
      extracted.files.get('memoryWorkspace.json')!.toString('utf-8'),
    ) as { nodes: Array<{ content: string }>; revisions: unknown[] };
    expect(payload.nodes.map((node) => node.content)).toEqual(['# 部署 v2']);
    expect(payload.revisions.length).toBeGreaterThan(0);

    const target = createDatabase(':memory:');
    try {
      await restoreBackup(deps(target), full.archive);
      expect(createMemoryWorkspaceService(deps(target)).read('a1', PATH)?.content).toBe(
        '# 部署 v1',
      );
      await restoreBackup(deps(target), incremental.archive);
      expect(createMemoryWorkspaceService(deps(target)).read('a1', PATH)?.content).toBe(
        '# 部署 v2',
      );
    } finally {
      target.close();
    }
  });
});
