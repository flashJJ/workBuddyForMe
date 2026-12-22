import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type {
  CapabilityCleanupResult,
  CapabilityHealth,
  CapabilityHealthIssue,
  CapabilityHealthReport,
  CapabilityManifest,
  CapabilityView,
} from '@wbfm/shared/schemas';
import { capabilityManifestSchema } from '@wbfm/shared/schemas';
import type { CapabilityRepository } from '@wbfm/database';
import type { CapabilityEffectDeps } from './effects/index';
import { verifyCapabilitySignature } from './signature';
import { dependencyIssues, findDependencyCycle, installedDependencyNodes } from './deps';
import { checkChecksums, checkEffect, issue } from './health/health-checks';

/**
 * v2.12 M3：能力包健康自检与无主目录清理。
 * 只读数据库行 + 磁盘；单包探测异常转 issue，不中断整份报告。
 */

const STALE_MS = 24 * 60 * 60 * 1000;
const PROTECTED_DIRS = new Set(['.staging', '.backup']);

export interface HealthScanInput {
  repo: CapabilityRepository;
  effects: CapabilityEffectDeps;
  rootDir: string;
  trustedKeys: Parameters<typeof verifyCapabilitySignature>[1];
}

/** 仓储只做 JSON.parse；健康检查必须再走一遍 schema，避免坏 JSON 结构进入探测 */
function readManifest(repo: CapabilityRepository, id: string): CapabilityManifest | null {
  try {
    const raw = repo.getManifest(id);
    if (!raw) return null;
    const parsed = capabilityManifestSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function scanPack(
  view: CapabilityView,
  input: HealthScanInput,
  installed: CapabilityView[],
  cycle: string[] | null,
): CapabilityHealth {
  const issues: CapabilityHealthIssue[] = [];
  const packDir = join(input.rootDir, view.id);
  if (!existsSync(packDir)) {
    issues.push(issue('pack_dir_missing', 'error', `能力包目录缺失：${view.id}`, view.id));
  }
  const manifest = readManifest(input.repo, view.id);
  if (!manifest) {
    issues.push(issue('manifest_invalid', 'error', '能力包清单无法解析或校验失败'));
  } else {
    if (existsSync(packDir)) issues.push(...checkChecksums(packDir, manifest));
    issues.push(...dependencyIssues(manifest, installed, cycle));
    try {
      issues.push(...checkEffect(view, manifest, input.effects, packDir));
    } catch (error) {
      issues.push(
        issue(
          'effect_missing',
          'error',
          'effect 探测异常',
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
    const signature = verifyCapabilitySignature(manifest, input.trustedKeys);
    if (signature.status === 'invalid' || signature.status === 'malformed') {
      issues.push(
        issue(
          'signature_invalid',
          'error',
          `签名无效：${signature.reason ?? signature.status}`,
          manifest.signatureKeyId,
        ),
      );
    } else if (signature.status === 'untrusted') {
      issues.push(
        issue(
          'signature_untrusted',
          'warn',
          `签名密钥未知：${manifest.signatureKeyId ?? '未指定 keyId'}`,
          manifest.signatureKeyId,
        ),
      );
    }
  }
  const status = issues.some((item) => item.severity === 'error')
    ? 'broken'
    : issues.length > 0
      ? 'warning'
      : 'ok';
  return { id: view.id, status, issues };
}

function listOrphans(rootDir: string, repo: CapabilityRepository): string[] {
  if (!existsSync(rootDir)) return [];
  return readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !PROTECTED_DIRS.has(entry.name))
    .map((entry) => entry.name)
    .filter((name) => !repo.get(name));
}

export function scanCapabilitiesHealth(input: HealthScanInput): CapabilityHealthReport {
  const installed = input.repo.list();
  const cycle = findDependencyCycle(installedDependencyNodes(input.repo));
  return {
    checkedAt: new Date().toISOString(),
    packs: installed.map((view) => scanPack(view, input, installed, cycle)),
    orphans: listOrphans(input.rootDir, input.repo),
  };
}

/** 清理：无数据库行的根目录 + 超过 24h 的 .staging / .backup 残留 */
export function cleanupCapabilityArtifacts(input: {
  repo: CapabilityRepository;
  rootDir: string;
}): CapabilityCleanupResult {
  const removed: string[] = [];
  const skipped: string[] = [];
  const remove = (name: string, path: string): void => {
    try {
      rmSync(path, { recursive: true, force: true });
      removed.push(name);
    } catch {
      skipped.push(name);
    }
  };

  for (const folder of PROTECTED_DIRS) {
    const dir = join(input.rootDir, folder);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = join(dir, entry.name);
      if (Date.now() - statSync(full).mtimeMs >= STALE_MS) {
        remove(`${folder}/${entry.name}`, full);
      }
    }
  }

  for (const orphan of listOrphans(input.rootDir, input.repo)) {
    remove(orphan, join(input.rootDir, orphan));
  }
  return { removed, skipped };
}
