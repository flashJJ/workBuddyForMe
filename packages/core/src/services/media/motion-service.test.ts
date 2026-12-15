import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createMotionService } from './motion-service';
import { createDatabase } from '@wbfm/database';

describe('motion-service', () => {
  let db: ReturnType<typeof createDatabase>;
  let svc: ReturnType<typeof createMotionService>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    svc = createMotionService(db);
  });

  afterEach(() => {
    db.close();
  });

  it('上传合法 VRMA 文件成功落库', () => {
    const buffer = buildFakeVrma();
    const motion = svc.importMotion({ filename: 'test.vrma', buffer, name: 'test' });
    expect(motion.id).toBeTruthy();
    expect(motion.fileRef).toMatch(/^motion-/);
    expect(motion.name).toBe('test');
    const read = svc.readFile(motion.fileRef);
    expect(read.byteLength).toBe(buffer.byteLength);
  });

  it('非 .vrma 扩展拒绝', () => {
    expect(() => svc.importMotion({ filename: 'a.vrm', buffer: new Uint8Array(4) })).toThrow(
      /仅支持 \.vrma/,
    );
  });

  it('超 10MB 拒绝', () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    expect(() => svc.importMotion({ filename: 'big.vrma', buffer: big })).toThrow(/超过 10MB/);
  });

  it('非 glb 魔数拒绝', () => {
    expect(() => svc.importMotion({ filename: 'a.vrma', buffer: new Uint8Array(4) })).toThrow(
      /不是合法的 glTF/,
    );
  });

  it('无 VRMC_vrm_animation 扩展的 glb 拒绝', () => {
    const glbNoVrma = buildFakeGlb({ extensionsUsed: [] });
    expect(() => svc.importMotion({ filename: 'a.vrma', buffer: glbNoVrma })).toThrow(
      /缺少 VRMC_vrm_animation 扩展/,
    );
  });

  it('删除后文件与记录一并移除', () => {
    const buffer = buildFakeVrma();
    const motion = svc.importMotion({ filename: 'del.vrma', buffer });
    svc.delete(motion.id);
    expect(svc.get(motion.id)).toBeNull();
    expect(() => svc.readFile(motion.fileRef)).toThrow();
  });

  it('fileRef 路径穿越被守卫', () => {
    expect(() => svc.readFile('../evil.vrma')).toThrow(/不存在/);
    expect(() => svc.readFile('motion-%2e%2e%2fevil.vrma')).toThrow(/不存在/);
  });

  // ── v2.2 M0：段 / 情绪档位 / 关系门槛 ──────────────────

  it('段与档位缺省：single + normal + 无门槛', () => {
    const motion = svc.importMotion({ filename: 'd.vrma', buffer: buildFakeVrma() });
    expect(motion.segment).toBe('single');
    expect(motion.mood).toBe('normal');
    expect(motion.entryKey).toBeUndefined();
    expect(motion.minRelationshipLevel).toBeUndefined();
  });

  it('显式段/档位/条目键/关系门槛落库并原样读回', () => {
    const motion = svc.importMotion({
      filename: 'b.vrma',
      buffer: buildFakeVrma(),
      name: '摸头循环段',
      segment: 'b_loop',
      mood: 'good',
      entryKey: 'head-pet',
      minRelationshipLevel: 2,
    });
    expect(motion).toMatchObject({
      segment: 'b_loop',
      mood: 'good',
      entryKey: 'head-pet',
      minRelationshipLevel: 2,
    });
    // 经 list/get 走同一行映射，读回一致
    expect(svc.list().find((m) => m.id === motion.id)).toMatchObject({
      segment: 'b_loop',
      mood: 'good',
      entryKey: 'head-pet',
      minRelationshipLevel: 2,
    });
    expect(svc.get(motion.id)).toMatchObject({ segment: 'b_loop', mood: 'good' });
  });

  it('v074 上传生成 canonicalId/SHA-256 与保守初始表现元数据', () => {
    const buffer = buildFakeVrma();
    const motion = svc.importMotion({ filename: 'meta.vrma', buffer });
    expect(motion.canonicalId).toBe(`vrma:${motion.id}`);
    expect(motion.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(motion.performance).toMatchObject({
      sourceKind: 'vrma', usage: 'unknown', distribution: 'user-import',
      reviewStatus: 'acquired', access: [],
    });
    expect(motion.createdAt).toBe(motion.updatedAt);
    expect(Number.isNaN(Date.parse(motion.createdAt))).toBe(false);
  });

  it('损坏或空 performance JSON 只标记 performanceValid=false，旧字段仍可读', () => {
    const motion = svc.importMotion({ filename: 'broken.vrma', buffer: buildFakeVrma() });
    for (const raw of ['{not-json', '']) {
      db.prepare('UPDATE motion_assets SET performance_json = ? WHERE id = ?').run(raw, motion.id);
      expect(svc.get(motion.id)).toMatchObject({
        id: motion.id, fileRef: motion.fileRef, performance: {}, performanceValid: false,
      });
    }
  });

  it('旧 SQLite 默认 createdAt 规范化为 ISO，updatedAt 缺失时回退该时间', () => {
    const motion = svc.importMotion({ filename: 'old-time.vrma', buffer: buildFakeVrma() });
    db.prepare(`UPDATE motion_assets SET created_at=?, updated_at=NULL WHERE id=?`)
      .run('2026-01-02 03:04:05', motion.id);
    expect(svc.get(motion.id)).toMatchObject({
      createdAt: '2026-01-02T03:04:05.000Z',
      updatedAt: '2026-01-02T03:04:05.000Z',
    });
  });

  it('库里出现词表外的段/档位/门槛时按缺省回落（读兼容，不炸整条记录）', () => {
    const motion = svc.importMotion({ filename: 'x.vrma', buffer: buildFakeVrma() });
    db.prepare(
      "UPDATE motion_assets SET segment='weird', mood='bogus', min_relationship_level=9 WHERE id = ?",
    ).run(motion.id);
    const read = svc.get(motion.id);
    expect(read?.segment).toBe('single');
    expect(read?.mood).toBe('normal');
    expect(read?.minRelationshipLevel).toBeUndefined();
  });
});

function buildFakeVrma(): Uint8Array {
  return buildFakeGlb({
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: { VRMC_vrm_animation: { specVersion: '1.0' } },
  });
}

function buildFakeGlb(extra: { extensionsUsed?: string[]; extensions?: unknown }): Uint8Array {
  const json = JSON.stringify({ asset: { version: '2.0' }, ...extra });
  const jsonBytes = new TextEncoder().encode(json);
  const total = 20 + jsonBytes.length;
  const buf = new ArrayBuffer(total);
  const dv = new DataView(buf);
  // GLB 规范：magic 与 chunk type 均为 LE uint32（'glTF' / 'JSON'）
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buf).set(jsonBytes, 20);
  return new Uint8Array(buf);
}
