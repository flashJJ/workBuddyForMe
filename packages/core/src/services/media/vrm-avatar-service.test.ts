import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { rmSync } from 'node:fs';
import { getDataDir } from '@wbfm/config';
import { DEFAULT_AVATAR_MODEL_ID } from '@wbfm/shared/schemas';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import { createVrmAvatarService } from './vrm-avatar-service';
import { patchVoiceSettings, readVoiceSettings } from '../../voice/voice-settings';
import {
  readCharacterVoiceProfile,
  updateCharacterVoiceProfile,
} from '../../voice/character/profiles-service';

describe('vrm-avatar-service', () => {
  let db: ReturnType<typeof createDatabase>;
  let svc: ReturnType<typeof createVrmAvatarService>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    svc = createVrmAvatarService(db);
  });

  afterEach(() => {
    db.close();
  });

  it('上传合法 VRM 文件成功落库', () => {
    const buffer = buildFakeVrm();
    const avatar = svc.importAvatar({ filename: 'test.vrm', buffer, name: 'test' });
    expect(avatar.id).toBeTruthy();
    expect(avatar.fileRef).toMatch(/^vrm-/);
    expect(avatar.name).toBe('test');
    expect(avatar.voiceSid).toBeNull();
    const read = svc.readFile(avatar.fileRef);
    expect(read.byteLength).toBe(buffer.byteLength);
  });

  it('导入时可带初始声线，并可单独更新/解绑', () => {
    const avatar = svc.importAvatar({
      filename: 'voice.vrm',
      buffer: buildFakeVrm(),
      voiceSid: 18,
    });
    expect(avatar.voiceSid).toBe(18);

    expect(svc.setVoiceSid(avatar.id, 58).voiceSid).toBe(58);
    expect(svc.get(avatar.id)?.voiceSid).toBe(58);
    expect(svc.setVoiceSid(avatar.id, null).voiceSid).toBeNull();
  });

  it('声线越界与不存在的记录拒绝更新', () => {
    const avatar = svc.importAvatar({ filename: 'voice.vrm', buffer: buildFakeVrm() });
    expect(() => svc.setVoiceSid(avatar.id, 103)).toThrow(/0-102/);
    expect(() => svc.setVoiceSid(avatar.id, -1)).toThrow(/0-102/);
    expect(() => svc.importAvatar({ filename: 'v.vrm', buffer: buildFakeVrm(), voiceSid: 200 })).toThrow(
      /0-102/,
    );
    expect(() => svc.setVoiceSid('not-exist', 3)).toThrow(/not-exist|不存在/);
  });

  it('非 .vrm 扩展拒绝', () => {
    expect(() => svc.importAvatar({ filename: 'a.glb', buffer: new Uint8Array(4) })).toThrow(
      /仅支持 \.vrm/,
    );
  });

  it('超 60MB 拒绝', () => {
    const big = new Uint8Array(60 * 1024 * 1024 + 1);
    expect(() => svc.importAvatar({ filename: 'big.vrm', buffer: big })).toThrow(/超过 60MB/);
  });

  it('非 glb 魔数拒绝', () => {
    expect(() => svc.importAvatar({ filename: 'a.vrm', buffer: new Uint8Array(4) })).toThrow(
      /不是合法的 glTF/,
    );
  });

  it('无 VRM 扩展的 glb 拒绝', () => {
    const glbNoVrm = buildFakeGlb({ extensionsUsed: [] });
    expect(() => svc.importAvatar({ filename: 'a.vrm', buffer: glbNoVrm })).toThrow(/缺少 VRM 扩展/);
  });

  it('内部引用越界（精简损坏的模型）拒绝导入', () => {
    const broken = buildFakeGlb({
      extensionsUsed: ['VRMC_vrm'],
      extensions: { VRMC_vrm: { meta: { name: 'Broken' } } },
      bufferViews: [{ buffer: 0, byteLength: 4 }],
      images: [{ bufferView: 9 }],
    });
    expect(() => svc.importAvatar({ filename: 'broken.vrm', buffer: broken })).toThrow(/不完整/);
  });

  it('删除后文件与记录一并移除', () => {
    const buffer = buildFakeVrm();
    const avatar = svc.importAvatar({ filename: 'del.vrm', buffer });
    svc.delete(avatar.id);
    expect(svc.get(avatar.id)).toBeNull();
    expect(() => svc.readFile(avatar.fileRef)).toThrow();
  });

  it('数据目录被外部清理后仍可导入（备份恢复场景）', () => {
    rmSync(getDataDir('vrmAvatars'), { recursive: true, force: true });
    const avatar = svc.importAvatar({ filename: 'restore.vrm', buffer: buildFakeVrm() });
    expect(svc.readFile(avatar.fileRef).byteLength).toBeGreaterThan(0);
  });

  it('fileRef 路径穿越被守卫', () => {
    expect(() => svc.readFile('../evil.vrm')).toThrow(/不存在/);
    expect(() => svc.readFile('vrm-%2e%2e%2fevil.vrm')).toThrow(/不存在/);
  });

  it('v7.70：删除正在使用的形象后 voice.avatarModelId 回落默认', () => {
    const avatar = svc.importAvatar({ filename: 'used.vrm', buffer: buildFakeVrm() });
    const settings = createSettingsRepository(db);
    patchVoiceSettings(settings, { avatarModelId: `vrm:${avatar.fileRef}` });
    svc.delete(avatar.id);
    expect(readVoiceSettings(settings).avatarModelId).toBe(DEFAULT_AVATAR_MODEL_ID);
  });

  it('v7.70 ARC-01：删除 VRM 同时清理以 vrm:<fileRef> 为键的角色声音卡', () => {
    const avatar = svc.importAvatar({ filename: 'voice-card.vrm', buffer: buildFakeVrm() });
    const settings = createSettingsRepository(db);
    const key = `vrm:${avatar.fileRef}`;
    updateCharacterVoiceProfile(settings, { avatarModelId: key, profile: { speed: 1.1 } });
    expect(readCharacterVoiceProfile(settings, key)).not.toBeNull();

    svc.delete(avatar.id);
    expect(readCharacterVoiceProfile(settings, key)).toBeNull();
  });

  it('v7.70 ARC-01：删除 VRM 默认保留自我域数据，返回保留快照供提示/审计', () => {
    const avatar = svc.importAvatar({ filename: 'self-data.vrm', buffer: buildFakeVrm() });
    const key = `vrm:${avatar.fileRef}`;
    db.prepare(
      `INSERT INTO avatar_selves(self_key, display_name, narrative, created_at, updated_at)
       VALUES (?, '小菲', '', '2027-01-01', '2027-01-01')`,
    ).run(key);
    db.prepare(
      `INSERT INTO avatar_self_memories(self_key, kind, content, source, created_at, updated_at)
       VALUES (?, 'experience', '记得那天', 'test', '2027-01-01', '2027-01-01')`,
    ).run(key);
    db.prepare(
      `INSERT INTO avatar_self_desires(self_key, kind, content, source, created_at, updated_at)
       VALUES ('vrm:other', 'wish', '另一形象的心愿', 'test', '2027-01-01', '2027-01-01')`,
    ).run();

    const result = svc.delete(avatar.id);

    expect(result.selfKey).toBe(key);
    expect(result.retainedSelfData).toEqual({
      total: 2,
      counts: { avatar_selves: 1, avatar_self_memories: 1 },
    });
    expect(svc.get(avatar.id)).toBeNull();
    expect((db.prepare('SELECT COUNT(*) AS n FROM avatar_selves WHERE self_key = ?').get(key) as { n: number }).n).toBe(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM avatar_self_memories WHERE self_key = ?').get(key) as { n: number }).n).toBe(1);
    // 其他形象的数据不受影响；默认策略不执行任何删除
    expect((db.prepare('SELECT COUNT(*) AS n FROM avatar_self_desires').get() as { n: number }).n).toBe(1);
  });
});

function buildFakeVrm(): Uint8Array {
  return buildFakeGlb({ extensionsUsed: ['VRMC_vrm'], extensions: { VRMC_vrm: { meta: { name: 'FakeVrm' } } } });
}

function buildFakeGlb(extra: Record<string, unknown>): Uint8Array {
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
