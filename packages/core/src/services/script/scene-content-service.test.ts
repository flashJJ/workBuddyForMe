import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCapabilityRepository, createDatabase } from '@wbfm/database';
import type { CapabilityManifest } from '@wbfm/shared/schemas';
import {
  createSceneContentService,
  mergeSceneContent,
  type ScenePackSource,
} from './scene-content-service';

describe('scene-content-service（v4.3 M2）', () => {
  let db: ReturnType<typeof createDatabase>;
  let root: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    root = mkdtempSync(join(tmpdir(), 'wbfm-scene-content-'));
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  function addPack(id: string, sceneId: string, status: 'enabled' | 'disabled' = 'enabled') {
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
    createCapabilityRepository(db).create({ manifest, status, effectRef: id });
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
    const service = createSceneContentService({ db, rootDir: root });
    expect(service.get()).toEqual({ version: 'none', scenes: [] });
  });

  it('启用包合并进快照，停用后回到空快照', () => {
    addPack('com.test.scene-pack', 'pack.test.nod');
    const service = createSceneContentService({ db, rootDir: root });
    const content = service.get();
    expect(content.version).toMatch(/^packs:/);
    expect(content.scenes.map((scene) => scene.id)).toEqual(['pack.test.nod']);

    const repo = createCapabilityRepository(db);
    repo.update('com.test.scene-pack', { status: 'disabled', effectRef: null });
    expect(service.get()).toEqual({ version: 'none', scenes: [] });
  });

  it('版本随启用集合变化', () => {
    addPack('com.test.a', 'pack.test.a');
    const service = createSceneContentService({ db, rootDir: root });
    const first = service.get().version;
    addPack('com.test.b', 'pack.test.b');
    const second = service.get().version;
    expect(first).toMatch(/^packs:/);
    expect(second).toMatch(/^packs:/);
    expect(first).not.toBe(second);
  });

  it('v7.71 U6-2：统一内容包的场景与交互链进入快照，停用后撤回', () => {
    const manifest = {
      id: 'com.test.content-pack',
      version: '1.0.0',
      kind: 'content-pack',
      name: '统一内容包',
      description: '',
      permissions: ['content:pack'],
      entry: 'payload/content-pack.json',
      dependencies: [],
      checksums: {},
    } as unknown as CapabilityManifest;
    createCapabilityRepository(db).create({ manifest, status: 'enabled', effectRef: 'com.test.content-pack' });
    mkdirSync(join(root, 'com.test.content-pack', 'payload'), { recursive: true });
    writeFileSync(
      join(root, 'com.test.content-pack', 'payload/content-pack.json'),
      JSON.stringify({
        name: '统一内容包',
        actions: ['procedural:motion.wave'],
        interactions: [
          {
            id: 'pack.test.hello', triggerKey: 'touch::head::tap', priority: 'normal', cooldownMs: 500,
            actions: [{ type: 'controller.flashExpression', tag: 'joy', durationMs: 1000 }],
          },
        ],
        scenes: [
          {
            id: 'pack.test.content-nod',
            triggers: ['touch::head::tap'],
            beats: [{ at: 0, cue: { kind: 'gesture', gesture: 'nod' } }],
          },
        ],
      }),
    );
    const service = createSceneContentService({ db, rootDir: root });
    const content = service.get();
    expect(content.scenes.map((scene) => scene.id)).toEqual(['pack.test.content-nod']);
    expect(content.interactions?.map((item) => item.id)).toEqual(['pack.test.hello']);
    expect(content.version).toMatch(/^packs:/);

    createCapabilityRepository(db).update('com.test.content-pack', { status: 'disabled', effectRef: null });
    expect(service.get()).toEqual({ version: 'none', scenes: [] });
  });

  it('v7.71 U6-2：跨包统一内容包交互链/场景冲突拒绝合并', () => {
    const source = {
      id: 'com.test.content-a', version: '1.0.0',
      scenes: [{
        id: 'pack.test.same', triggers: [], priority: 2 as const, cooldownMs: 0, interrupt: 'all' as const,
        beats: [{ at: 0, cue: { kind: 'gesture' as const, gesture: 'nod' as const } }],
      }],
      interactions: [{
        id: 'pack.test.chain', triggerKey: 'touch::head::tap', priority: 'normal' as const, cooldownMs: 1,
        actions: [{ type: 'controller.tap' as const }],
      }],
    };
    expect(() => mergeSceneContent([], [source])).not.toThrow();
    expect(() => mergeSceneContent([], [source, { ...source, id: 'com.test.content-b' }])).toThrow(/冲突/);
  });

  it('跨包 id 冲突拒绝合并', () => {
    const source: ScenePackSource = {
      id: 'a',
      version: '1',
      payload: {
        name: 'a',
        description: '',
        scenes: [
          {
            id: 'pack.test.same',
            triggers: [],
            priority: 2,
            cooldownMs: 0,
            interrupt: 'all',
            beats: [{ at: 0, cue: { kind: 'gesture', gesture: 'nod' } }],
          },
        ],
      },
    };
    expect(() => mergeSceneContent([source])).not.toThrow();
    expect(() => mergeSceneContent([source, { ...source, id: 'b' }])).toThrow(/冲突/);
  });
});
