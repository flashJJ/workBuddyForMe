import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createInstalledEventScriptRepository,
  createReportWidgetRepository,
  createWorkflowRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { CapabilityTrustedKey } from '@wbfm/shared/schemas';
import { createMotionService } from '../../services/media/motion-service';
import { createSceneContentService } from '../../services/script/scene-content-service';
import { createSkillService } from '../../skills/skill-service';
import type { McpRegistry } from '../../mcp/registry';
import { createCapabilityService } from '../capability-service';
import { buildFakeVrma, ed25519Pair, trustedKey } from '../capability-test-helpers';
import { readContentPackPayload } from '../effects/content-pack';
import { parseCapabilityZip } from '../manifest';
import { buildSamplePack } from '../samples';
import {
  contentPackZip,
  contentPayload,
  signedPack,
} from './content-pack-fixtures';

describe('v7.71 U6-2：统一内容包能力与降级', () => {
  let db: DatabaseInstance;
  let root: string;
  let capabilitiesRoot: string;
  let motions: ReturnType<typeof createMotionService>;
  let settings: {
    capabilitySignaturePolicy: 'off' | 'warn' | 'require';
    capabilityTrustedKeys: CapabilityTrustedKey[];
  };
  let service: ReturnType<typeof createCapabilityService>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-content-pack-'));
    setDataRootForTest(root);
    db = createDatabase();
    capabilitiesRoot = join(root, 'capabilities');
    const skillsDir = join(root, 'skills');
    const skills = createSkillService({ db }, { skillsDir, seedBuiltins: false });
    const mcp = {
      createServer: vi.fn(),
      removeServer: vi.fn(),
    } as unknown as McpRegistry;
    motions = createMotionService(db);
    settings = { capabilitySignaturePolicy: 'warn', capabilityTrustedKeys: [] };
    service = createCapabilityService({
      db,
      skills,
      mcp,
      workflows: createWorkflowRepository(db),
      motions,
      eventScripts: createInstalledEventScriptRepository(db),
      reportWidgets: createReportWidgetRepository(db),
      settings: { get: () => settings },
      rootDir: capabilitiesRoot,
      skillsDir,
    });
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  it('示例内容包装入/启用/停用/卸载并联动场景与交互链快照', () => {
    const installed = service.install(buildSamplePack('content-pack'));
    expect(installed).toMatchObject({
      id: 'com.example.sample.content-pack',
      kind: 'content-pack',
      status: 'disabled',
      effectRef: null,
    });
    const enabled = service.enable(installed.id);
    expect(enabled).toMatchObject({
      status: 'enabled',
      effectRef: 'com.example.sample.content-pack',
    });
    const contentService = createSceneContentService({ db, rootDir: capabilitiesRoot });
    const snapshot = contentService.get();
    expect(snapshot.scenes.map((scene) => scene.id)).toContain('pack.sample.nod-wave');
    expect(snapshot.interactions?.map((item) => item.id)).toEqual(['pack.sample-hello']);
    expect(snapshot.version).toMatch(/^packs:/);

    expect(service.disable(installed.id).status).toBe('disabled');
    expect(contentService.get()).toEqual({ version: 'none', scenes: [] });
    expect(service.enable(installed.id).status).toBe('enabled');
    expect(contentService.get().interactions).toHaveLength(1);

    service.uninstall(installed.id);
    expect(service.list()).toEqual([]);
    expect(existsSync(join(capabilitiesRoot, installed.id))).toBe(false);
  });

  it('伪造未登记动作与越权桌面能力默认拒绝，且不留下半启用包', () => {
    const forged = service.install(contentPackZip(contentPayload({ actions: ['vrma:forged'] })));
    expect(() => service.enable(forged.id)).toThrow(/未登记的动作资产：vrma:forged/);
    expect(service.list().find((item) => item.id === forged.id)).toMatchObject({
      status: 'disabled',
      effectRef: null,
    });
    service.uninstall(forged.id);
    expect(service.list()).toEqual([]);
    expect(existsSync(join(capabilitiesRoot, 'com.test.content-pack'))).toBe(false);

    const desktop = service.install(contentPackZip(contentPayload({ requires: ['desktop-write'] })));
    expect(() => service.enable(desktop.id)).toThrow(/不允许声明桌面能力：desktop-write/);
    service.uninstall(desktop.id);
    expect(service.list()).toEqual([]);

    expect(() =>
      service.install(contentPackZip(contentPayload(), { permissions: ['content:pack', 'desktop:write'] })),
    ).toThrow(/不允许声明桌面能力：desktop:write/);

    expect(() => service.install(contentPackZip(contentPayload(), { permissions: [] })))
      .toThrow(/缺少必需权限：content:pack/);
  });

  it('声明引用动作库 VRMA：升级替换声明，删除资产后健康检查报告可读 missing', () => {
    const asset = motions.importMotion({ filename: 'hit.vrma', buffer: new Uint8Array(buildFakeVrma()) });
    const canonical = asset.canonicalId!;
    const installed = service.install(
      contentPackZip(contentPayload({ actions: [canonical], requires: ['body', 'prop'] })),
    );
    service.enable(installed.id);
    expect(service.health().packs[0]).toMatchObject({ id: installed.id, status: 'ok', issues: [] });

    const upgraded = service.upgrade(
      installed.id,
      contentPackZip(
        contentPayload({
          actions: ['procedural:motion.wave', 'pose:pose.bow'],
          scenes: [
            {
              id: 'pack.test.upgraded',
              triggers: ['touch::head::tap'],
              beats: [{ at: 0, cue: { kind: 'motion', motion: 'procedural:motion.wave' } }],
            },
          ],
        }),
        { version: '1.1.0' },
      ),
    );
    expect(upgraded.capability).toMatchObject({ version: '1.1.0', status: 'enabled' });
    expect(readContentPackPayload(join(capabilitiesRoot, installed.id)).actions)
      .toEqual(['procedural:motion.wave', 'pose:pose.bow']);

    const missing = service.install(
      contentPackZip(contentPayload({ actions: [canonical] }), {
        id: 'com.test.content-pack-missing', version: '1.0.0',
      }),
    );
    service.enable(missing.id);
    motions.delete(asset.id);
    const report = service.health();
    const pack = report.packs.find((item) => item.id === missing.id)!;
    expect(pack.status).toBe('broken');
    expect(pack.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'content_missing',
        severity: 'error',
        message: expect.stringContaining(`未登记的动作资产：${canonical}`),
      }),
    ]));
  });

  it('保留签名与版本解析：require 策略拒绝未签名，有效签名可安装', () => {
    settings.capabilitySignaturePolicy = 'require';
    const { privateKey, publicKeyPem } = ed25519Pair();
    settings.capabilityTrustedKeys = [trustedKey('local-test', publicKeyPem)];
    expect(() => service.install(contentPackZip(contentPayload()))).toThrow(/签名策略要求有效签名/);
    const installed = service.install(signedPack(contentPayload(), privateKey, 'local-test'));
    expect(installed.status).toBe('disabled');
    expect(installed.signatureStatus).toBe('valid');
    expect(parseCapabilityZip(signedPack(contentPayload(), privateKey, 'local-test')).manifest.kind)
      .toBe('content-pack');
  });

  it('升级失败回滚旧声明并保留旧版本可用', () => {
    const installed = service.install(contentPackZip(contentPayload()));
    service.enable(installed.id);
    const before = readFileSync(
      join(capabilitiesRoot, installed.id, 'payload/content-pack.json'),
      'utf8',
    );
    expect(() =>
      service.upgrade(
        installed.id,
        contentPackZip(contentPayload({ actions: ['vrma:forged'] }), { version: '2.0.0' }),
      ),
    ).toThrow(/未登记的动作资产/);
    const after = service.list().find((item) => item.id === installed.id)!;
    expect(after).toMatchObject({ version: '1.0.0', status: 'enabled' });
    expect(readFileSync(join(capabilitiesRoot, installed.id, 'payload/content-pack.json'), 'utf8'))
      .toBe(before);
  });
});
