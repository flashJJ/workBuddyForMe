import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as getCatalog } from './route';
import { POST as uploadMotion } from '../route';
import { DELETE as deleteMotion, GET as getMotion } from '../[id]/route';
import { GET as getMotionFile } from '../[id]/file/route';

const petStatus = vi.fn();
vi.mock('@wbfm/core/pet', async (importOriginal) => ({
  ...await importOriginal<typeof import('@wbfm/core/pet')>(),
  createPetChannelClient: () => ({ status: petStatus }),
}));

function buildFakeVrma(): Uint8Array {
  const json = JSON.stringify({
    asset: { version: '2.0' },
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: { VRMC_vrm_animation: { specVersion: '1.0' } },
  });
  const jsonBytes = new TextEncoder().encode(json);
  const total = 20 + jsonBytes.length;
  const buf = new ArrayBuffer(total);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buf).set(jsonBytes, 20);
  return new Uint8Array(buf);
}

function uploadRequest(): Request {
  const form = new FormData();
  form.append('file', new Blob([buildFakeVrma() as unknown as BlobPart]), 'catalog.vrma');
  return new Request('http://x/api/motions', { method: 'POST', body: form });
}

describe('GET /api/motions/catalog', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-motion-catalog-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
    petStatus.mockReset();
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });

  it('真实上传行进入统一投影；无 rig 时不猜播放，非法 rig 同样为 null', async () => {
    const uploaded = await uploadMotion(uploadRequest());
    expect(uploaded.status).toBe(201);
    const motion = (await uploaded.json()).data.motion;

    const response = await getCatalog(new Request('http://x/api/motions/catalog'));
    expect(response.status).toBe(200);
    const catalog = (await response.json()).data.catalog;
    const userEntries = catalog.entries.filter(
      (entry: { distribution: string }) => entry.distribution === 'user-import',
    );
    const builtinEntries = catalog.entries.filter(
      (entry: { distribution: string }) => entry.distribution === 'builtin',
    );
    expect(userEntries).toHaveLength(1);
    expect(builtinEntries).toHaveLength(32);
    expect(builtinEntries.every((entry: { id: string; fileRef: string; bundle: { ok: boolean } }) =>
      ((entry.id.startsWith('vrma:booth-') && entry.fileRef.startsWith('booth/')) ||
        (entry.id.startsWith('vrma:original-') && entry.fileRef.startsWith('original/'))) &&
      entry.bundle.ok,
    )).toBe(true);
    expect(catalog.entries[0]).toMatchObject({
      id: motion.canonicalId,
      fileRef: motion.fileRef,
      checksum: motion.checksum,
      sourceKind: 'vrma',
      distribution: 'user-import',
      reviewStatus: 'acquired',
      access: [],
    });
    expect(catalog.rig).toBeNull();
    expect(catalog.entries[0]).toMatchObject({ metadataValid: true, issues: [] });
    expect(catalog.entries[0].playability.preview).toEqual({ ok: false, reason: 'rig-unknown' });

    const invalid = await getCatalog(new Request('http://x/api/motions/catalog?rig=vrm9'));
    const invalidBody = (await invalid.json()).data;
    expect(invalidBody.catalog.rig).toBeNull();
    expect(invalidBody.rigSource).toBe('unknown');

    const explicit = await getCatalog(new Request('http://x/api/motions/catalog?rig=vrm0'));
    expect((await explicit.json()).data).toMatchObject({
      rigSource: 'explicit', catalog: { rig: 'vrm0' },
    });
    const vrm1 = await getCatalog(new Request('http://x/api/motions/catalog?rig=vrm1'));
    const body = (await vrm1.json()).data.catalog;
    expect(body.rig).toBe('vrm1');
    expect(body.entries[0].playability.preview.ok).toBe(false);
  });

  it('modelId 从已导入 VRM 元数据推断 rig，并标明不是当前实例加载确认', async () => {
    db.prepare(`INSERT INTO vrm_avatars(id,name,file_ref,byte_length,meta_json,created_at)
      VALUES('avatar-vrm1','VRM1','vrm-catalog.vrm',1024,?,?)`)
      .run(JSON.stringify({ name: 'VRM1', vrmVersion: '1.0' }), '2026-01-01T00:00:00.000Z');
    const byRef = await getCatalog(new Request(
      'http://x/api/motions/catalog?modelId=vrm%3Avrm-catalog.vrm',
    ));
    expect((await byRef.json()).data).toMatchObject({
      rigSource: 'vrm-metadata', catalog: { rig: 'vrm1' },
    });
    const byId = await getCatalog(new Request(
      'http://x/api/motions/catalog?modelId=vrm%3Aavatar-vrm1',
    ));
    expect((await byId.json()).data).toMatchObject({
      rigSource: 'vrm-metadata', catalog: { rig: 'vrm1' },
    });
  });

  it('current-pet 区分控制通道 rig、未知与不可用，不伪造模型来源', async () => {
    petStatus.mockResolvedValueOnce({ rig: 'vrm1' });
    const hit = await getCatalog(new Request('http://x/api/motions/catalog?rig=current-pet'));
    expect((await hit.json()).data).toMatchObject({ rigSource: 'current-pet', catalog: { rig: 'vrm1' } });

    petStatus.mockResolvedValueOnce({ rig: null });
    const unknown = await getCatalog(new Request('http://x/api/motions/catalog?rig=current-pet'));
    expect((await unknown.json()).data).toMatchObject({ rigSource: 'current-pet-unknown' });

    petStatus.mockRejectedValueOnce(new Error('MCP disabled'));
    const unavailable = await getCatalog(new Request('http://x/api/motions/catalog?rig=current-pet'));
    expect((await unavailable.json()).data).toMatchObject({ rigSource: 'current-pet-unavailable' });
  });

  it('删除后重新投影不再包含该资产，旧 motion:<fileRef> 解析也失效', async () => {
    const uploaded = await uploadMotion(uploadRequest());
    const motion = (await uploaded.json()).data.motion;
    const deleted = await deleteMotion(
      new Request(`http://x/api/motions/${motion.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: motion.id }) },
    );
    expect(deleted.status).toBe(200);

    const response = await getCatalog(new Request('http://x/api/motions/catalog'));
    const catalog = (await response.json()).data.catalog;
    expect(catalog.entries.filter(
      (entry: { distribution: string }) => entry.distribution === 'user-import',
    )).toEqual([]);
    expect(catalog.entries).toHaveLength(32);
    expect(catalog.stats.total).toBe(32);
    expect(catalog.entries.some((entry: { legacyIds: string[] }) =>
      entry.legacyIds.includes(`motion:${motion.fileRef}`),
    )).toBe(false);
    await expect(getMotion(
      new Request(`http://x/api/motions/${motion.id}`),
      { params: Promise.resolve({ id: motion.id }) },
    )).resolves.toMatchObject({ status: 404 });
    await expect(getMotionFile(
      new Request(`http://x/api/motions/${motion.fileRef}/file`),
      { params: Promise.resolve({ id: motion.fileRef }) },
    )).resolves.toMatchObject({ status: 404 });
    expect(existsSync(join(tempRoot, 'motions', motion.fileRef))).toBe(false);
  });
});
