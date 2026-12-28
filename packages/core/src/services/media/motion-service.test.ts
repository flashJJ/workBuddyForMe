import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import { createMotionService } from './motion-service';
import { patchVoiceSettings, readVoiceSettings } from '../../voice/voice-settings';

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

  it('删除后文件与记录一并移除；正在使用时 idleMotionId 回落默认（v7.70）', () => {
    const buffer = buildFakeVrma();
    const motion = svc.importMotion({ filename: 'del.vrma', buffer });
    const settings = createSettingsRepository(db);
    patchVoiceSettings(settings, { idleMotionId: `motion:${motion.fileRef}` });
    svc.delete(motion.id);
    expect(svc.get(motion.id)).toBeNull();
    expect(() => svc.readFile(motion.fileRef)).toThrow();
    expect(readVoiceSettings(settings).idleMotionId).toBe(DEFAULT_VOICE_SETTINGS.idleMotionId);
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

  it('评审更新深合并 license/rig，保留身份、旧策略列和既有非白名单键', () => {
    const before = svc.importMotion({
      filename: 'review.vrma', buffer: buildFakeVrma(), source: '旧来源', note: '旧备注',
      segment: 'b_loop', mood: 'good', entryKey: 'wave', minRelationshipLevel: 2,
    });
    db.prepare('UPDATE motion_assets SET performance_json = ? WHERE id = ?')
      .run(JSON.stringify({
        ...before.performance, auditKept: 'yes', license: null, rigCompatibility: null,
      }), before.id);
    const updated = svc.updatePerformance(before.id, {
      usage: 'idle', access: ['preview', 'story'], reviewStatus: 'load-passed',
      loopQuality: 'seamless', sourceUrl: 'https://example.test/a.vrma', author: '作者',
      durationMs: 1200, license: { id: 'CC0-1.0', redistribution: 'yes' },
      rigCompatibility: { vrm1: 'load-passed' },
    });
    expect(updated.updatedAt).not.toBe(before.updatedAt);
    expect(Date.parse(updated.updatedAt!) > Date.parse(before.updatedAt!)).toBe(true);
    expect(updated).toMatchObject({
      id: before.id, canonicalId: before.canonicalId, checksum: before.checksum,
      fileRef: before.fileRef, byteLength: before.byteLength, createdAt: before.createdAt,
      source: '旧来源', note: '旧备注', segment: 'b_loop', mood: 'good',
      entryKey: 'wave', minRelationshipLevel: 2, performanceValid: true,
      performance: {
        sourceKind: 'vrma', auditKept: 'yes', usage: 'idle', access: ['preview', 'story'],
        reviewStatus: 'load-passed', loopQuality: 'seamless', durationMs: 1200,
        license: {
          id: 'CC0-1.0', redistribution: 'yes', commercial: 'unknown',
          modification: 'unknown',
        },
        rigCompatibility: { vrm0: 'unknown', vrm1: 'load-passed', live2d: 'unknown' },
      },
    });
    const second = svc.updatePerformance(before.id, {
      license: { commercial: 'yes', evidenceRef: 'ledger#1' },
      rigCompatibility: { vrm0: 'incompatible' },
    });
    expect(second.performance).toMatchObject({
      license: { id: 'CC0-1.0', commercial: 'yes', redistribution: 'yes', evidenceRef: 'ledger#1' },
      rigCompatibility: { vrm0: 'incompatible', vrm1: 'load-passed', live2d: 'unknown' },
    });
    expect(svc.list().find((item) => item.id === before.id)?.performance).toEqual(second.performance);
  });

  it('approved/builtin/capability-pack 与身份、旧字段、sourceKind 均不可通过 service 写入', () => {
    const motion = svc.importMotion({ filename: 'guard.vrma', buffer: buildFakeVrma() });
    const readRaw = () => db.prepare(
      'SELECT performance_json, updated_at FROM motion_assets WHERE id = ?',
    ).get(motion.id);
    const before = readRaw();
    const forbidden: Array<Record<string, unknown>> = [
      { reviewStatus: 'approved' }, { distribution: 'builtin' },
      { distribution: 'capability-pack' }, { sourceKind: 'procedural' },
      { id: 'other' }, { name: 'other' }, { canonicalId: 'vrma:other' }, { fileRef: 'other.vrma' },
      { checksum: 'b'.repeat(64) }, { byteLength: 1 }, { createdAt: '2020-01-01' },
      { updatedAt: '2020-01-01' }, { performanceValid: false }, { segment: 'b_loop' },
      { mood: 'good' }, { entryKey: 'x' }, { minRelationshipLevel: 3 },
      { note: 'x' }, { source: 'x' }, { legacyIds: ['x'] }, { unknown: 'x' },
    ];
    for (const patch of forbidden) {
      expect(() => svc.updatePerformance(motion.id, patch)).toThrow();
    }
    expect(readRaw()).toEqual(before);
  });

  it('expectedUpdatedAt 兼容 SQLite UTC 文本；冲突和不存在分别抛 409/404 且不覆盖', () => {
    const motion = svc.importMotion({ filename: 'lock.vrma', buffer: buildFakeVrma() });
    db.prepare('UPDATE motion_assets SET updated_at = ? WHERE id = ?')
      .run('2026-01-02 03:04:05', motion.id);
    const expected = '2026-01-02T03:04:05.000Z';
    const updated = svc.updatePerformance(motion.id, { author: '第一次' }, expected);
    expect(updated.performance).toMatchObject({ author: '第一次' });
    expect(() => svc.updatePerformance(motion.id, { author: '覆盖' }, expected))
      .toThrow(/已被其他操作更新/);
    expect(svc.get(motion.id)?.performance).toMatchObject({ author: '第一次' });
    expect(() => svc.updatePerformance('missing', { author: 'x' })).toThrow(/不存在/);
  });

  it('损坏 performance JSON 时拒绝覆盖，原文与 updated_at 不变', () => {
    const motion = svc.importMotion({ filename: 'broken-update.vrma', buffer: buildFakeVrma() });
    db.prepare('UPDATE motion_assets SET performance_json = ? WHERE id = ?')
      .run('{broken', motion.id);
    const before = db.prepare('SELECT performance_json, updated_at FROM motion_assets WHERE id = ?')
      .get(motion.id);
    expect(() => svc.updatePerformance(motion.id, { author: 'x' })).toThrow(/已损坏/);
    expect(db.prepare('SELECT performance_json, updated_at FROM motion_assets WHERE id = ?')
      .get(motion.id)).toEqual(before);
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
