import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCapabilityRepository, createDatabase } from '@wbfm/database';
import type { CapabilityManifest } from '@wbfm/shared/schemas';
import {
  createPropContentService,
  mergePropContent,
  type PropPackSource,
} from './index';

describe('prop-content-service（v4.3 M3）', () => {
  let db: ReturnType<typeof createDatabase>;
  let root: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    root = mkdtempSync(join(tmpdir(), 'wbfm-prop-content-'));
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  function addPack(id: string, propId: string, status: 'enabled' | 'disabled' = 'enabled') {
    const manifest = {
      id,
      version: '1.0.0',
      kind: 'prop-pack',
      name: id,
      description: '',
      permissions: ['prop:pack'],
      entry: 'payload/prop-pack.json',
      dependencies: [],
      checksums: {},
    } as unknown as CapabilityManifest;
    createCapabilityRepository(db).create({ manifest, status, effectRef: id });
    mkdirSync(join(root, id, 'payload/assets'), { recursive: true });
    writeFileSync(
      join(root, id, 'payload/prop-pack.json'),
      JSON.stringify({
        name: id,
        props: [
          {
            id: propId,
            kind: 'stage',
            file: 'payload/assets/cube.glb',
            license: 'CC0-1.0',
            position: [0, 0, 0],
          },
        ],
      }),
    );
    writeFileSync(join(root, id, 'payload/assets/cube.glb'), 'glTF-test');
  }

  function addScenePack(id: string, sceneId: string) {
    const manifest = {
      id,
      version: '1.0.0',
      kind: 'scene-pack',
      name: id,
      description: '',
      permissions: ['scene:pack'],
      entry: 'payload/scene-pack.json',
      dependencies: [],
      checksums: {},
    } as unknown as CapabilityManifest;
    createCapabilityRepository(db).create({ manifest, status: 'enabled', effectRef: id });
    mkdirSync(join(root, id, 'payload'), { recursive: true });
    writeFileSync(
      join(root, id, 'payload/scene-pack.json'),
      JSON.stringify({
        name: id,
        scenes: [
          {
            id: sceneId,
            triggers: [],
            beats: [{ at: 0, cue: { kind: 'gesture', gesture: 'nod' } }],
          },
        ],
      }),
    );
  }

  it('没有启用包时返回空快照', () => {
    const service = createPropContentService({ db, rootDir: root });
    expect(service.get()).toEqual({ version: 'none', packs: [], props: [], sceneSets: [], guests: [] });
  });

  it('启用包合并进快照，生成资源 URL；停用后回到空快照', () => {
    addPack('com.test.prop-pack', 'pack.test.cube');
    const service = createPropContentService({ db, rootDir: root });
    const content = service.get();
    expect(content.version).toMatch(/^packs:/);
    expect(content.props.map((prop) => prop.id)).toEqual(['pack.test.cube']);
    expect(content.packs).toEqual([{ id: 'com.test.prop-pack', version: '1.0.0' }]);

    const url = new URL(content.props[0]!.url, 'http://localhost');
    expect(url.pathname).toBe('/api/prop-assets');
    expect(url.searchParams.get('pack')).toBe('com.test.prop-pack');
    expect(url.searchParams.get('file')).toBe('payload/assets/cube.glb');

    const repo = createCapabilityRepository(db);
    repo.update('com.test.prop-pack', { status: 'disabled', effectRef: null });
    expect(service.get()).toEqual({ version: 'none', packs: [], props: [], sceneSets: [], guests: [] });
  });

  it('版本随启用集合变化', () => {
    addPack('com.test.a', 'pack.test.a');
    const service = createPropContentService({ db, rootDir: root });
    const first = service.get().version;
    addPack('com.test.b', 'pack.test.b');
    const second = service.get().version;
    expect(first).toMatch(/^packs:/);
    expect(second).toMatch(/^packs:/);
    expect(first).not.toBe(second);
  });

  it('跨包 id 冲突拒绝合并', () => {
    const source: PropPackSource = {
      id: 'a',
      version: '1',
      payload: {
        name: 'a',
        description: '',
        props: [
          {
            id: 'pack.test.same',
            kind: 'stage',
            file: 'payload/assets/cube.glb',
            license: 'CC0-1.0',
            position: [0, 0, 0],
          },
        ],
      },
    };
    expect(() => mergePropContent([source])).not.toThrow();
    expect(() => mergePropContent([source, { ...source, id: 'b' }])).toThrow(/冲突/);
  });

  it('v6.13：聚合内容包的场景组与客串角色卡，跨包重复 id 拒绝', () => {
    addPack('com.test.pack', 'pack.test.cup');
    const packDir = join(root, 'com.test.pack', 'payload');
    writeFileSync(
      join(packDir, 'scene-sets.json'),
      JSON.stringify({
        name: 'picnic',
        sceneSets: [
          {
            id: 'scene.picnic',
            presets: {
              stage: [{ id: 'pack.test.cup', x: 0, y: 0, z: 0.3, rotationY: 0 }],
            },
          },
        ],
      }),
    );
    writeFileSync(
      join(packDir, 'guests.json'),
      JSON.stringify({ name: 'guests', guests: [{ id: 'neighbor', model: 'vrm:builtin:feibi' }] }),
    );

    const content = createPropContentService({ db, rootDir: root }).get();
    expect(content.sceneSets.map((spec) => spec.id)).toEqual(['scene.picnic']);
    expect(content.guests.map((card) => card.id)).toEqual(['neighbor']);

    addPack('com.test.dup', 'pack.test.dup');
    const dupDir = join(root, 'com.test.dup', 'payload');
    writeFileSync(
      join(dupDir, 'scene-sets.json'),
      JSON.stringify({
        name: 'dup',
        sceneSets: [{ id: 'scene.picnic', presets: { pet: [{ id: 'pack.test.dup', x: 0, y: 0, z: 0, rotationY: 0 }] } }],
      }),
    );
    expect(() => createPropContentService({ db, rootDir: root }).get()).toThrow(/场景组 id 冲突/);
  });

  it('v6.15 M1：内容包列表含停用包、来源、许可与问题', () => {
    addPack('com.test.pack', 'pack.test.cup');
    const manifest = {
      id: 'com.test.broken',
      version: '0.9.0',
      kind: 'prop-pack',
      name: 'broken',
      description: '',
      permissions: ['prop:pack'],
      entry: 'payload/prop-pack.json',
      dependencies: [],
      checksums: { 'payload/prop-pack.json': 'a'.repeat(64) },
    } as unknown as CapabilityManifest;
    createCapabilityRepository(db).create({ manifest, status: 'disabled' });

    const rows = createPropContentService({ db, rootDir: root }).listPacks();
    expect(rows).toHaveLength(2);

    const enabled = rows.find((row) => row.id === 'com.test.pack');
    expect(enabled).toMatchObject({
      kind: 'prop-pack',
      status: 'enabled',
      sourceDir: 'capabilities/com.test.pack',
      checksums: 0,
      licenses: ['CC0-1.0'],
      counts: { props: 1, scenes: 0, sceneSets: 0, guests: 0 },
      problems: [],
      lastError: null,
    });

    const broken = rows.find((row) => row.id === 'com.test.broken');
    expect(broken).toMatchObject({ status: 'disabled', checksums: 1 });
    expect(broken?.problems.length).toBeGreaterThan(0);
  });

  it('v6.15 M1：场景包按场景数量计入内容包列表', () => {
    addScenePack('com.test.scene-pack', 'pack.test.nod');
    const rows = createPropContentService({ db, rootDir: root }).listPacks();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'com.test.scene-pack',
      kind: 'scene-pack',
      status: 'enabled',
      sourceDir: 'capabilities/com.test.scene-pack',
      licenses: [],
      counts: { props: 0, scenes: 1, sceneSets: 0, guests: 0 },
      problems: [],
    });
  });

  it('资源读取只服务已启用包与已声明文件', () => {
    addPack('com.test.prop-pack', 'pack.test.cube');
    const service = createPropContentService({ db, rootDir: root });

    const asset = service.readAsset('com.test.prop-pack', 'payload/assets/cube.glb');
    expect(asset.contentType).toBe('model/gltf-binary');
    expect(asset.buffer.toString('utf8')).toBe('glTF-test');

    expect(() => service.readAsset('com.test.prop-pack', 'payload/assets/other.glb')).toThrow(
      /不存在/,
    );
    expect(() => service.readAsset('com.test.missing', 'payload/assets/cube.glb')).toThrow(
      /不存在/,
    );

    const repo = createCapabilityRepository(db);
    repo.update('com.test.prop-pack', { status: 'disabled', effectRef: null });
    expect(() =>
      service.readAsset('com.test.prop-pack', 'payload/assets/cube.glb'),
    ).toThrow(/不存在/);
  });
});
