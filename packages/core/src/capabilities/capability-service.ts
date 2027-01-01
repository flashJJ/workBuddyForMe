import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getDataDir } from '@wbfm/config';
import { createCapabilityRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type {
  CapabilityKind,
  CapabilityView,
  CapabilityHealthReport,
  CapabilityCleanupResult,
  CapabilityInstallPreview,
  CapabilityManifest,
} from '@wbfm/shared/schemas';
import { buildSamplePack } from './samples';
import { parseCapabilityZip } from './manifest';
import {
  disableCapabilityEffect,
  enableCapabilityEffect,
  uninstallCapabilityEffect,
  type CapabilityEffectDeps,
} from './effects/index';
import {
  upgradeCapability,
  type CapabilityUpgradeResult,
} from './upgrade';
import { assertDependencies } from './upgrade-preflight';
import {
  cleanupCapabilityArtifacts,
  scanCapabilitiesHealth,
} from './health';
import {
  annotateCapabilityView,
  assertManifestSignature,
  errorMessage,
  signatureContext,
  type CapabilityInstallOptions,
  type CapabilityServiceDeps,
} from './service/capability-support';
import { buildInstallPreview } from './service/install-preview';

export type { CapabilityInstallOptions, CapabilityServiceDeps };

/**
 * v2.10 能力包服务：安装（校验+落盘）、启停（effect 注册/撤销）、卸载（清理磁盘与记录）。
 * fail-closed：任一步失败都不留下半启用状态；依赖/冲突在安装前拒绝。
 */

export function createCapabilityService(deps: CapabilityServiceDeps) {
  const repo = createCapabilityRepository(deps.db);
  const rootDir = deps.rootDir ?? getDataDir('capabilities');
  const skillsDir = deps.skillsDir ?? getDataDir('skills');
  const effects: CapabilityEffectDeps = {
    skills: deps.skills,
    mcp: deps.mcp,
    skillsDir,
    workflows: deps.workflows,
    motions: deps.motions,
    eventScripts: deps.eventScripts,
    reportWidgets: deps.reportWidgets,
  };

  const packDir = (id: string): string => join(rootDir, id);

  return {
    list(): CapabilityView[] {
      const context = signatureContext(deps);
      return repo
        .list()
        .map((view) => annotateCapabilityView(view, context, repo.getManifest(view.id)));
    },

    /**
     * v7.70 SEC-02：安装预览。解析/校验/依赖预检与安装一致，但不落盘、不启用、不启动进程。
     * mcp 包展示 command/args/env/url/headers；skill 包校验清单并展示 payload 文件清单。
     */
    preview(buffer: Uint8Array): CapabilityInstallPreview {
      const { manifest, files } = parseCapabilityZip(buffer);
      const context = signatureContext(deps);
      assertManifestSignature(manifest, context);
      if (repo.get(manifest.id)) throw ApiError.conflict(`能力包已安装：${manifest.id}`);
      assertDependencies(repo, manifest);
      return buildInstallPreview(manifest, files, buffer, context);
    },

    /** v7.70 SEC-02：升级预览（语义同安装预览；不替换目录、不启用、不启动进程） */
    previewUpgrade(id: string, buffer: Uint8Array): CapabilityInstallPreview {
      const capability = repo.get(id);
      if (!capability) throw ApiError.notFound('能力包', id);
      const { manifest, files } = parseCapabilityZip(buffer);
      if (manifest.id !== id) throw ApiError.validation(`清单 id 与目标不一致：${manifest.id}`);
      if (manifest.kind !== capability.kind) {
        throw ApiError.validation(`升级不允许修改 kind：${capability.kind} → ${manifest.kind}`);
      }
      const context = signatureContext(deps);
      assertManifestSignature(manifest, context);
      assertDependencies(repo, manifest);
      return buildInstallPreview(manifest, files, buffer, context);
    },

    /**
     * 安装 ZIP：校验清单/校验和/签名/权限/依赖 → 落盘 → 建行（默认 disabled）。
     * v7.70 SEC-02：任何类型安装后都不自动启用；mcp/skill 还必须携带与预览一致的 ZIP 指纹。
     * 安装成功与失败均写审计（不落包正文）。
     */
    install(buffer: Uint8Array, options: CapabilityInstallOptions = {}): CapabilityView {
      let manifest: CapabilityManifest | undefined;
      let touched = false;
      try {
        const parsed = parseCapabilityZip(buffer);
        manifest = parsed.manifest;
        const { files } = parsed;
        const context = signatureContext(deps);
        assertManifestSignature(manifest, context);
        const preview = buildInstallPreview(manifest, files, buffer, context);
        if (preview.requiresConfirmation && options.confirmedFingerprint !== preview.fingerprint) {
          throw ApiError.validation('该能力包含可执行内容，安装前必须预览并显式确认');
        }
        if (repo.get(manifest.id)) throw ApiError.conflict(`能力包已安装：${manifest.id}`);
        assertDependencies(repo, manifest);

        const dir = packDir(manifest.id);
        touched = true;
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        for (const [path, bytes] of Object.entries(files)) {
          const target = join(dir, path);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, bytes);
        }
        const created = repo.create({ manifest, status: 'disabled' });
        const view = options.enable
          ? this.enable(manifest.id)
          : annotateCapabilityView(created, context, manifest);
        deps.audit?.safeAppend({
          kind: 'capability_installed',
          actor: 'user',
          tool: manifest.id,
          decision: 'allow',
          reasonCode: 'installed',
          outcome: `kind:${manifest.kind};version:${manifest.version};status:${view.status};signature:${view.signatureStatus ?? 'unknown'};source:${options.source ?? 'manual'}`,
        });
        return view;
      } catch (error) {
        if (touched && manifest) {
          rmSync(packDir(manifest.id), { recursive: true, force: true });
          if (repo.get(manifest.id)) repo.remove(manifest.id);
        }
        deps.audit?.safeAppend({
          kind: 'capability_install_failed',
          actor: 'user',
          tool: manifest?.id ?? 'capability_pack',
          decision: 'deny',
          reasonCode: 'install_failed',
          outcome: `kind:${manifest?.kind ?? 'unknown'};source:${options.source ?? 'manual'};error:${errorMessage(error).replace(/\s+/g, ' ').slice(0, 200)}`,
        });
        throw error;
      }
    },

    enable(id: string): CapabilityView {
      const capability = repo.get(id);
      if (!capability) throw ApiError.notFound('能力包', id);
      const context = signatureContext(deps);
      const manifest = repo.getManifest(id);
      if (capability.status === 'enabled') {
        return annotateCapabilityView(capability, context, manifest);
      }
      if (!manifest) throw ApiError.validation('能力包清单损坏，请重新安装');
      const dir = packDir(id);
      if (!existsSync(dir)) throw ApiError.validation('能力包文件缺失，请重新安装');
      assertManifestSignature(manifest, context);
      assertDependencies(repo, manifest);

      try {
        const effectRef = enableCapabilityEffect(manifest, dir, effects);
        return annotateCapabilityView(
          repo.update(id, {
            status: 'enabled',
            effectRef,
            lastError: null,
          })!,
          context,
          manifest,
        );
      } catch (error) {
        repo.update(id, {
          status: 'disabled',
          effectRef: null,
          lastError: errorMessage(error),
        });
        throw error instanceof ApiError
          ? error
          : ApiError.validation(`能力包启用失败：${errorMessage(error)}`);
      }
    },

    disable(id: string): CapabilityView {
      const capability = repo.get(id);
      if (!capability) throw ApiError.notFound('能力包', id);
      const context = signatureContext(deps);
      const manifest = repo.getManifest(id);
      if (capability.status === 'disabled') return annotateCapabilityView(capability, context, manifest);
      try {
        if (manifest && capability.effectRef) {
          disableCapabilityEffect(manifest, capability.effectRef, effects);
        }
      } catch (error) {
        repo.update(id, { lastError: errorMessage(error) });
        throw ApiError.validation(`能力包停用失败：${errorMessage(error)}`);
      }
      return annotateCapabilityView(
        repo.update(id, {
          status: 'disabled',
          effectRef: null,
          lastError: null,
        })!,
        context,
        manifest,
      );
    },

    uninstall(id: string): void {
      const capability = repo.get(id);
      if (!capability) throw ApiError.notFound('能力包', id);
      const manifest = repo.getManifest(id);
      const effectRef = capability.effectRef;
      const dependents = repo
        .listEnabled()
        .filter((item) => item.id !== id && item.manifest?.dependencies.some((dep) => dep.id === id));
      if (dependents.length > 0) {
        throw ApiError.conflict(
          `仍有能力包依赖它：${dependents.map((item) => item.id).join(', ')}`,
        );
      }
      if (capability.status === 'enabled') this.disable(id);
      if (manifest) uninstallCapabilityEffect(manifest, effectRef, effects);
      rmSync(packDir(id), { recursive: true, force: true });
      repo.remove(id);
    },

    upgrade(
      id: string,
      buffer: Uint8Array,
      options: {
        confirmDowngrade?: boolean;
        expectedVersion?: string;
        repair?: boolean;
        confirmedFingerprint?: string;
      } = {},
    ): CapabilityUpgradeResult {
      return upgradeCapability({
        id,
        buffer,
        repo,
        effects,
        rootDir,
        ...options,
        hooks: {
          assertSignature: (manifest) =>
            assertManifestSignature(manifest, signatureContext(deps)),
          annotate: (view, manifest) => annotateCapabilityView(view, signatureContext(deps), manifest),
        },
      });
    },

    /** v2.12 M3：按需健康自检（始终验签，不受安装策略影响） */
    health(): CapabilityHealthReport {
      return scanCapabilitiesHealth({
        repo,
        effects,
        rootDir,
        trustedKeys: signatureContext(deps).keys,
      });
    },

    /** v2.12 M3：清理无主目录 + 超过 24h 的升级残留 */
    cleanupArtifacts(): CapabilityCleanupResult {
      return cleanupCapabilityArtifacts({ repo, rootDir });
    },

    sample(kind: CapabilityKind = 'skill'): Uint8Array {
      return buildSamplePack(kind, {
        motionAsset: deps.sampleMotionAsset?.() ?? undefined,
      });
    },
  };
}

export type CapabilityService = ReturnType<typeof createCapabilityService>;
