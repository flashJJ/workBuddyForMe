import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET, PATCH, DELETE } from './route';
import { POST as uploadMotion } from '../route';
import { GET as getCatalog } from '../catalog/route';

function buildFakeVrma(): Uint8Array {
  const json = JSON.stringify({
    asset: { version: '2.0' },
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: { VRMC_vrm_animation: { specVersion: '1.0' } },
  });
  const jsonBytes = new TextEncoder().encode(json);
  const buffer = new ArrayBuffer(20 + jsonBytes.length);
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, buffer.byteLength, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buffer).set(jsonBytes, 20);
  return new Uint8Array(buffer);
}

async function upload(): Promise<{ id: string; updatedAt: string; performance: Record<string, unknown> }> {
  const form = new FormData();
  form.append('file', new Blob([buildFakeVrma() as unknown as BlobPart]), 'patch.vrma');
  const response = await uploadMotion(new Request('http://x/api/motions', { method: 'POST', body: form }));
  expect(response.status).toBe(201);
  return (await response.json()).data.motion;
}

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

function patch(id: string, body: unknown) {
  return PATCH(new Request(`http://x/api/motions/${id}`, {
    method: 'PATCH', body: JSON.stringify(body),
  }), context(id));
}

function rawPatch(id: string, body: string) {
  return PATCH(new Request(`http://x/api/motions/${id}`, { method: 'PATCH', body }), context(id));
}

async function getMotion(id: string) {
  const response = await GET(new Request(`http://x/api/motions/${id}`), context(id));
  expect(response.status).toBe(200);
  return (await response.json()).data.motion;
}

describe('PATCH /api/motions/:id — 受控评审元数据', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-motion-patch-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });

  it('合法增量更新可经 GET 读回，updatedAt 改变且 expectedUpdatedAt 不进入 JSON', async () => {
    const before = await upload();
    const response = await patch(before.id, {
      expectedUpdatedAt: before.updatedAt,
      usage: 'idle',
      distribution: 'local-trial',
      access: ['preview', 'story', 'idlePool'],
      loopQuality: 'seamless',
      sourceUrl: 'https://example.test/patch.vrma',
      author: '测试作者',
      durationMs: 2345,
      license: { id: 'CC0-1.0', commercial: 'yes', redistribution: 'yes', evidenceRef: 'ledger#1' },
      rigCompatibility: { vrm1: 'load-passed' },
    });
    expect(response.status).toBe(200);
    const returned = (await response.json()).data.motion;
    expect(returned.updatedAt).not.toBe(before.updatedAt);
    expect(returned.performance).toMatchObject({
      sourceKind: 'vrma', usage: 'idle', distribution: 'local-trial',
      access: ['preview', 'story', 'idlePool'], reviewStatus: 'acquired',
      loopQuality: 'seamless', durationMs: 2345,
      sourceUrl: 'https://example.test/patch.vrma', author: '测试作者',
      license: { id: 'CC0-1.0', commercial: 'yes', redistribution: 'yes', evidenceRef: 'ledger#1' },
      rigCompatibility: { vrm0: 'unknown', vrm1: 'load-passed', live2d: 'unknown' },
    });
    expect(returned.performance).not.toHaveProperty('expectedUpdatedAt');
    expect(returned.id).toBe(before.id);
    expect(returned.canonicalId).toBe(`vrma:${before.id}`);
    const read = await getMotion(before.id);
    expect(read).toEqual(returned);
  });

  it('rig 加载记录不会自动提升 reviewStatus；显式 dynamic-passed 也只保存为本地评审记录', async () => {
    const motion = await upload();
    const loaded = await patch(motion.id, { rigCompatibility: { vrm1: 'dynamic-passed' } });
    expect(loaded.status).toBe(200);
    expect((await loaded.json()).data.motion.performance).toMatchObject({ reviewStatus: 'acquired' });
    const explicit = await patch(motion.id, { reviewStatus: 'dynamic-passed' });
    expect(explicit.status).toBe(200);
    expect((await explicit.json()).data.motion.performance.reviewStatus).toBe('dynamic-passed');
  });

  it('拒绝 approved、builtin/capability-pack 和身份/旧策略字段，原行不变', async () => {
    const before = await upload();
    const forbidden: Array<Record<string, unknown>> = [
      { reviewStatus: 'approved' }, { distribution: 'builtin' },
      { distribution: 'capability-pack' }, { sourceKind: 'procedural' },
      { id: 'other' }, { name: 'other' }, { canonicalId: 'vrma:other' }, { fileRef: 'other.vrma' },
      { checksum: 'b'.repeat(64) }, { byteLength: 1 }, { createdAt: '2020-01-01' },
      { performance: { reviewStatus: 'approved' } },
      { performanceValid: false }, { segment: 'b_loop' }, { mood: 'good' },
      { entryKey: 'x' }, { minRelationshipLevel: 3 }, { note: 'x' }, { source: 'x' },
    ];
    for (const body of forbidden) {
      const response = await patch(before.id, body);
      expect(response.status, JSON.stringify(body)).toBe(422);
      expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    }
    expect(await getMotion(before.id)).toEqual(before);
  });

  it('非法枚举、URL、空 access、超长字段和非法嵌套键均为 422 且不部分写入', async () => {
    const before = await upload();
    const invalid: unknown[] = [
      { reviewStatus: 'approved-ish' }, { usage: 'unknown' }, { loopQuality: 'perfect' },
      { access: [] }, { access: ['admin'] }, { sourceUrl: 'not-a-url' },
      { author: '' }, { durationMs: -1 }, { license: { commercial: 'maybe' } },
      { license: { unknown: 'yes' } }, { rigCompatibility: { vrm9: 'load-passed' } },
      { rigCompatibility: { vrm1: 'guessed' } }, { unknown: true },
    ];
    for (const body of invalid) {
      const response = await patch(before.id, body);
      expect(response.status, JSON.stringify(body)).toBe(422);
    }
    expect(await getMotion(before.id)).toEqual(before);
  });

  it('expectedUpdatedAt 冲突返回 409 CONFLICT，且不覆盖第一次更新', async () => {
    const before = await upload();
    const first = await patch(before.id, { author: '第一次' });
    const firstMotion = (await first.json()).data.motion;
    const stale = await patch(before.id, {
      expectedUpdatedAt: before.updatedAt, author: '过期覆盖', reviewStatus: 'rejected',
    });
    expect(stale.status).toBe(409);
    expect((await stale.json()).error.code).toBe('CONFLICT');
    const current = await getMotion(before.id);
    expect(current.performance).toMatchObject({ author: '第一次', reviewStatus: 'acquired' });
    expect(current.updatedAt).toBe(firstMotion.updatedAt);
    const retry = await patch(before.id, {
      expectedUpdatedAt: current.updatedAt, author: '基于新版本重试',
    });
    expect(retry.status).toBe(200);
  });

  it('不存在 id 返回 404；空对象、仅锁字段、数组/null/非法 JSON 返回 422', async () => {
    const missing = await patch('missing-id', { author: 'x' });
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.code).toBe('NOT_FOUND');

    const motion = await upload();
    for (const body of [{}, { expectedUpdatedAt: motion.updatedAt }]) {
      expect((await patch(motion.id, body)).status).toBe(422);
    }
    for (const body of ['[]', 'null', '"text"', '{bad-json']) {
      const response = await rawPatch(motion.id, body);
      expect(response.status).toBe(422);
      expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('PATCH 后统一 catalog 读回新评审，但未 approved/动态通过时不开放 idlePool', async () => {
    const before = await upload();
    const response = await patch(before.id, {
      usage: 'idle', access: ['preview', 'idlePool'], reviewStatus: 'load-passed',
      rigCompatibility: { vrm1: 'load-passed' },
    });
    expect(response.status).toBe(200);
    const catalogResponse = await getCatalog(new Request(
      'http://x/api/motions/catalog?rig=vrm1',
    ));
    const catalog = (await catalogResponse.json()).data.catalog;
    expect(catalog.entries[0]).toMatchObject({
      usage: 'idle', reviewStatus: 'load-passed', access: ['preview', 'idlePool'],
    });
    expect(catalog.entries[0].playability.preview.ok).toBe(true);
    expect(catalog.entries[0].playability.idlePool).toMatchObject({
      ok: false, reason: 'review-required',
    });
  });

  it('GET/DELETE 旧契约保持可用', async () => {
    const motion = await upload();
    expect((await GET(new Request('http://x'), context(motion.id))).status).toBe(200);
    const deleted = await DELETE(new Request('http://x', { method: 'DELETE' }), context(motion.id));
    expect(deleted.status).toBe(200);
    expect((await deleted.json()).data).toEqual({ deleted: true });
    expect((await GET(new Request('http://x'), context(motion.id))).status).toBe(404);
  });
});
