#!/usr/bin/env node
/**
 * v7.70 ENG-06：发布状态对账脚本（GitHub Releases × package.json 版本 × 发布产物）。
 *
 * 背景：审计发现公开 Release 存在 3 个 untagged-* 残留、3 个旧版本在 v7.70.0 发布后 10 分钟被批量转正、
 * 同一 tag 被移动重推 3 次、发行说明与真实状态不一致。仓库内原先没有发布对账脚本，
 * 发布后是否「版本/tag/资产/状态」一致只能靠人工翻页面。
 *
 * 本脚本只读不写（不调用任何 GitHub 写 API）：
 * - 远程：读取 `gh api repos/<owner>/<repo>/releases`（snake_case）或
 *   `gh release list --json tagName,isDraft,isPrerelease,publishedAt,assets` / `gh release view`（camelCase）导出的 JSON；
 * - 本地：root package.json 版本、可选发布产物目录（latest.yml / build-info.json / sbom.cdx.json 的版本核对）；
 * - 检查：目标 tag `v<version>` 的 Release 存在且唯一、状态符合 `--expect draft|published`、
 *   必要资产齐全（core：exe/blockmap/latest.yml；full 追加 SHA256SUMS.txt/build-info.json/sbom.cdx.json）、
 *   历史异常（untagged-* 释放、旧版本在更高版本之后发布）、本地产物版本漂移。
 * - 输出：逐条 errors/warnings + 汇总；`--json-out` 写机器可读结果；`--strict` 把 warning 升级为失败。
 * - `--ignore-history`：跳过 untagged/发布顺序历史检查（适合只核对单个草稿 Release 的 CI 步骤）。
 *
 * 用法：
 *   gh release list --json tagName,isDraft,isPrerelease,publishedAt,assets > releases.json
 *   node scripts/release-reconcile.mjs --releases releases.json --expect published --assets full --strict
 *   node scripts/release-reconcile.mjs --version 7.70.0 --releases releases.json --assets core   # 历史基线
 *   node scripts/release-reconcile.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_EXTRA_ASSETS = ['SHA256SUMS.txt', 'build-info.json', 'sbom.cdx.json'];
const INSTALLER_PREFIX = 'WorkBuddyForMe-Setup-';

function argValue(argv, name, fallback) {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : fallback;
}

/** 把 gh api（snake_case）或 gh release --json（camelCase）的返回统一成内部结构。 */
export function normalizeReleases(input) {
  const list = Array.isArray(input) ? input : input && typeof input === 'object' ? [input] : [];
  return list.map((release) => {
    const rawAssets = Array.isArray(release.assets) ? release.assets : [];
    return {
      tag: String(release.tagName ?? release.tag_name ?? release.tag ?? ''),
      name: String(release.name ?? ''),
      draft: Boolean(release.isDraft ?? release.draft),
      prerelease: Boolean(release.isPrerelease ?? release.prerelease ?? false),
      publishedAt: release.publishedAt ?? release.published_at ?? null,
      createdAt: release.createdAt ?? release.created_at ?? null,
      assets: rawAssets
        .map((asset) => (typeof asset === 'string' ? { name: asset, size: null } : { name: String(asset.name ?? ''), size: asset.size ?? null }))
        .filter((asset) => asset.name !== ''),
    };
  });
}

/** 解析 vX.Y.Z（允许后缀 -pre 等），仅取前三段数字；无法解析返回 null。 */
export function parseVersion(tag) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(tag).trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersion(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/** 发布 Release 必须具备的资产：core 为安装三件套；full 追加校验清单/SBOM（v7.70.0 之后的发布要求）。 */
export function requiredAssets(version, assetSet = 'core') {
  const installer = `${INSTALLER_PREFIX}${version}.exe`;
  const core = [installer, `${installer}.blockmap`, 'latest.yml'];
  return assetSet === 'full' ? [...core, ...CORE_EXTRA_ASSETS] : core;
}

/**
 * 纯分析：给定统一后的 releases（normalizeReleases 输出）与期望，返回 errors/warnings/状态摘要。
 * 不读文件系统，便于自测与单测。
 */
export function analyzeReleaseState({
  releases,
  version,
  tag = `v${version}`,
  expect = 'any',
  assetSet = 'core',
  strict = false,
  ignoreHistory = false,
}) {
  const errors = [];
  const warnings = [];
  const list = Array.isArray(releases) ? releases : [];
  const matches = list.filter((release) => release.tag === tag);
  let target = null;
  let state = 'missing';

  if (matches.length === 0) {
    errors.push(`未找到 tag 为 ${tag} 的 Release（versions 期望 v${version}）`);
  } else if (matches.length > 1) {
    errors.push(`tag ${tag} 存在 ${matches.length} 条 Release（同名重复，需人工清理）`);
  } else {
    target = matches[0];
    state = target.draft ? 'draft' : 'published';
    if (expect !== 'any' && expect !== state) {
      errors.push(`Release ${tag} 状态为 ${state}，与期望 ${expect} 不一致`);
    }
    const required = requiredAssets(version, assetSet);
    const names = new Set(target.assets.map((asset) => asset.name));
    for (const name of required) {
      if (!names.has(name)) errors.push(`Release ${tag} 缺少资产：${name}`);
    }
    if (assetSet === 'core') {
      const missingExtras = CORE_EXTRA_ASSETS.filter((name) => !names.has(name));
      if (missingExtras.length > 0) {
        warnings.push(
          `Release ${tag} 未包含校验/SBOM 资产（--assets full 可强制检查；v7.70.0 历史发布早于接线）：${missingExtras.join(', ')}`,
        );
      }
    }
    if (target.prerelease) warnings.push(`Release ${tag} 标记为 prerelease（正式发布应确认是否有意）`);
  }

  const history = { untagged: [], outOfOrder: [], latestByVersion: null, latestByPublishedAt: null };
  if (!ignoreHistory) {
    history.untagged = list
      .filter((release) => !release.tag || release.tag.startsWith('untagged-'))
      .map((release) => release.tag || release.name || '(empty tag)');
    if (history.untagged.length > 0) {
      errors.push(`存在 untagged Release（tag 被删除/重建或历史草稿被转正，需在 GitHub 清理）：${history.untagged.join(', ')}`);
    }
    const published = list
      .filter((release) => !release.draft && release.tag && parseVersion(release.tag))
      .map((release) => ({ release, version: parseVersion(release.tag), publishedAt: release.publishedAt ? Date.parse(release.publishedAt) : null }));
    if (published.length > 0) {
      const byVersion = [...published].sort((a, b) => compareVersion(a.version, b.version));
      const highest = byVersion.at(-1);
      history.latestByVersion = highest.release.tag;
      const withTime = published.filter((item) => Number.isFinite(item.publishedAt));
      if (withTime.length > 0) {
        const latestByTime = [...withTime].sort((a, b) => b.publishedAt - a.publishedAt)[0];
        history.latestByPublishedAt = latestByTime.release.tag;
        if (
          history.latestByVersion &&
          history.latestByPublishedAt &&
          history.latestByVersion !== history.latestByPublishedAt
        ) {
          warnings.push(
            `按语义版本最新为 ${history.latestByVersion}，但按 publishedAt 最新为 ${history.latestByPublishedAt}` +
              '（历史版本被批量转正/重推会导致版本发现异常，需人工核对）',
          );
        }
        for (const item of withTime) {
          if (compareVersion(item.version, highest.version) < 0 && item.publishedAt > highest.publishedAt) {
            history.outOfOrder.push(item.release.tag);
          }
        }
        if (history.outOfOrder.length > 0) {
          warnings.push(
            `旧版本在 ${highest.release.tag} 之后才发布（publishedAt 晚于最新版本）：${history.outOfOrder.join(', ')}`,
          );
        }
      }
    }
  }

  if (strict) {
    for (const warning of warnings) errors.push(`[strict] ${warning}`);
  }

  return {
    version,
    tag,
    expect,
    assetSet,
    strict,
    state,
    target: target
      ? {
          tag: target.tag,
          draft: target.draft,
          prerelease: target.prerelease,
          publishedAt: target.publishedAt,
          assets: target.assets.map((asset) => asset.name),
        }
      : null,
    requiredAssets: requiredAssets(version, assetSet),
    history,
    errors,
    warnings,
  };
}

/** 读取本地发布产物目录，核对 latest.yml / build-info.json / sbom.cdx.json 的版本是否与 package.json 一致。 */
export function checkLocalArtifacts({ dir, version }) {
  const errors = [];
  const warnings = [];
  const notes = [];
  if (!dir || !fs.existsSync(dir)) {
    notes.push(`本地发布产物目录不存在，跳过分发本地产物版本核对：${dir ?? '(未指定)'}`);
    return { errors, warnings, notes, checked: false };
  }
  notes.push(`本地发布产物目录：${dir}`);
  const latestPath = path.join(dir, 'latest.yml');
  if (fs.existsSync(latestPath)) {
    const match = /^version:\s*['"]?([^'"\s]+)['"]?/m.exec(fs.readFileSync(latestPath, 'utf8'));
    if (!match) errors.push(`latest.yml 未找到 version 字段：${latestPath}`);
    else if (match[1] !== version) errors.push(`latest.yml 版本 ${match[1]} 与 package.json ${version} 不一致`);
  } else {
    warnings.push(`本地缺少 latest.yml（${dir}）`);
  }
  const infoPath = path.join(dir, 'build-info.json');
  if (fs.existsSync(infoPath)) {
    try {
      const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
      if (info.version !== version) errors.push(`build-info.json 版本 ${info.version} 与 package.json ${version} 不一致`);
    } catch (error) {
      errors.push(`build-info.json 无法解析：${error.message}`);
    }
  } else {
    warnings.push(`本地缺少 build-info.json（${dir}）`);
  }
  const sbomPath = path.join(dir, 'sbom.cdx.json');
  if (fs.existsSync(sbomPath)) {
    try {
      const sbom = JSON.parse(fs.readFileSync(sbomPath, 'utf8'));
      const sbomVersion = sbom?.metadata?.component?.version;
      if (sbomVersion !== version) errors.push(`sbom.cdx.json 版本 ${sbomVersion} 与 package.json ${version} 不一致`);
    } catch (error) {
      errors.push(`sbom.cdx.json 无法解析：${error.message}`);
    }
  }
  return { errors, warnings, notes, checked: true };
}

function renderReport(analysis, local, tagLabel) {
  const lines = [];
  const stateLabel = { draft: 'draft', published: 'published', missing: 'missing' }[analysis.state] ?? analysis.state;
  const assetCount = analysis.target ? analysis.target.assets.length : 0;
  lines.push(
    `release-reconcile: ${analysis.tag} 状态=${stateLabel} 期望=${analysis.expect} 资产=${assetCount} 项（${analysis.assetSet}）`,
  );
  if (analysis.target) {
    lines.push(`  资产：${analysis.target.assets.join(', ') || '(无)'}`);
    if (analysis.target.publishedAt) lines.push(`  publishedAt：${analysis.target.publishedAt}`);
  }
  for (const note of local.notes) lines.push(`  · ${note}`);
  for (const note of local.warnings) lines.push(`  ! ${note}`);
  for (const error of local.errors) lines.push(`  ✗ ${error}`);
  for (const warning of analysis.warnings) lines.push(`  ! ${warning}`);
  for (const error of analysis.errors) lines.push(`  ✗ ${error}`);
  const failed = [...local.errors, ...analysis.errors].length > 0;
  const count = failed ? [...local.errors, ...analysis.errors].length : 0;
  lines.push(
    failed
      ? `release-reconcile: FAIL（${tagLabel}；${count} 个错误 / ${analysis.warnings.length + local.warnings.length} 个警告）`
      : `release-reconcile: PASS（${tagLabel}；状态 ${stateLabel}，资产 ${assetCount} 项；0 错误 / ${analysis.warnings.length + local.warnings.length} 个警告）`,
  );
  return { text: lines.join('\n'), failed };
}

/**
 * 读取 JSON：兼容 UTF-8（含/不含 BOM）与 UTF-16LE/BE（Windows PowerShell 5.1 `>` 重定向会写 UTF-16LE），
 * 避免 `gh release list ... > releases.json` 在 Windows 下因 BOM/编码导致 JSON.parse 失败。
 */
function readJson(file) {
  const buffer = fs.readFileSync(file);
  let text;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    text = buffer.subarray(2).toString('utf16le');
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    text = swapped.toString('utf16le');
  } else {
    text = buffer.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  }
  return JSON.parse(text);
}

function selfTest() {
  const check = (condition, message) => {
    if (!condition) throw new Error(`release-reconcile 自测失败：${message}`);
  };
  const baseVersion = '7.71.0';
  const fullAssets = requiredAssets(baseVersion, 'full').map((name) => ({ name }));
  const clean = analyzeReleaseState({
    releases: normalizeReleases([
      { tagName: `v${baseVersion}`, isDraft: false, isPrerelease: false, publishedAt: '2027-01-02T00:00:00Z', assets: fullAssets },
    ]),
    version: baseVersion,
    expect: 'published',
    assetSet: 'full',
  });
  check(clean.errors.length === 0 && clean.warnings.length === 0, '干净发布状态应通过');
  check(clean.state === 'published', '应识别 published 状态');

  const draftMismatch = analyzeReleaseState({
    releases: normalizeReleases([
      { tagName: `v${baseVersion}`, isDraft: true, assets: fullAssets },
    ]),
    version: baseVersion,
    expect: 'published',
    assetSet: 'full',
  });
  check(draftMismatch.errors.some((e) => e.includes('与期望 published 不一致')), '应检出 draft/published 期望不一致');

  const missingAssets = analyzeReleaseState({
    releases: normalizeReleases([
      { tagName: `v${baseVersion}`, isDraft: true, assets: [{ name: `WorkBuddyForMe-Setup-${baseVersion}.exe` }] },
    ]),
    version: baseVersion,
    expect: 'draft',
    assetSet: 'full',
  });
  check(missingAssets.errors.some((e) => e.includes('缺少资产')), '应检出缺失资产');

  const history = analyzeReleaseState({
    releases: normalizeReleases([
      { tagName: 'untagged-abc', isDraft: false, publishedAt: '2027-01-01T00:00:00Z', assets: [] },
      { tagName: 'v7.70.0', isDraft: false, publishedAt: '2027-01-01T00:00:00Z', assets: [] },
      { tagName: `v${baseVersion}`, isDraft: false, publishedAt: '2026-12-31T00:00:00Z', assets: fullAssets },
    ]),
    version: baseVersion,
    expect: 'published',
    assetSet: 'full',
  });
  check(history.errors.some((e) => e.includes('untagged')), '应检出 untagged Release');
  check(history.warnings.some((w) => w.includes('按语义版本最新')), '应检出发布顺序/最新版本不一致');
  check(history.warnings.some((w) => w.includes('旧版本在')), '应检出旧版本晚于新版本发布');
  const strictHistory = analyzeReleaseState({
    releases: normalizeReleases([
      { tagName: `v${baseVersion}`, isDraft: false, publishedAt: '2026-12-31T00:00:00Z', assets: fullAssets },
      { tagName: 'v7.70.0', isDraft: false, publishedAt: '2027-01-01T00:00:00Z', assets: [] },
    ]),
    version: baseVersion,
    expect: 'published',
    assetSet: 'full',
    strict: true,
  });
  check(strictHistory.errors.some((e) => e.startsWith('[strict]')), 'strict 应把 warning 升级为 error');
  const ignored = analyzeReleaseState({
    releases: normalizeReleases([
      { tagName: 'untagged-abc', isDraft: false, publishedAt: '2027-01-01T00:00:00Z', assets: [] },
      { tagName: `v${baseVersion}`, isDraft: true, assets: fullAssets },
    ]),
    version: baseVersion,
    expect: 'draft',
    assetSet: 'full',
    ignoreHistory: true,
  });
  check(ignored.errors.length === 0, 'ignoreHistory 应跳过历史异常');
  check(requiredAssets(baseVersion, 'core')[0] === `WorkBuddyForMe-Setup-${baseVersion}.exe`, 'core 资产集应含安装包');
  check(requiredAssets(baseVersion, 'full').includes('sbom.cdx.json'), 'full 资产集应含 SBOM');
  console.log('release-reconcile 自测通过（干净/状态不符/缺资产/untagged/发布顺序/strict/ignoreHistory/purge 资产集）');
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    selfTest();
    return;
  }
  const rootVersion = readJson(path.join(ROOT, 'package.json')).version;
  const version = argValue(argv, '--version', rootVersion);
  const tag = argValue(argv, '--tag', `v${version}`);
  const expect = argValue(argv, '--expect', 'any');
  const assetSet = argValue(argv, '--assets', 'core');
  const releasesPath = argValue(argv, '--releases', '');
  const dir = argValue(argv, '--dir', path.join(ROOT, 'apps', 'desktop', 'release'));
  const jsonOut = argValue(argv, '--json-out', '');
  const strict = argv.includes('--strict');
  const ignoreHistory = argv.includes('--ignore-history');

  if (!['any', 'draft', 'published'].includes(expect)) {
    console.error(`release-reconcile: --expect 只能是 any|draft|published，收到 ${expect}`);
    process.exit(2);
  }
  if (!['core', 'full'].includes(assetSet)) {
    console.error(`release-reconcile: --assets 只能是 core|full，收到 ${assetSet}`);
    process.exit(2);
  }
  let releases = [];
  if (releasesPath) {
    if (!fs.existsSync(releasesPath)) {
      console.error(`release-reconcile: releases 文件不存在：${releasesPath}`);
      process.exit(2);
    }
    try {
      releases = normalizeReleases(readJson(releasesPath));
    } catch (error) {
      console.error(`release-reconcile: releases JSON 无法解析：${error.message}`);
      process.exit(2);
    }
  } else {
    console.error('release-reconcile: 需要 --releases <gh-release-list.json>（离线对账；本脚本不访问网络）');
    process.exit(2);
  }

  const analysis = analyzeReleaseState({ releases, version, tag, expect, assetSet, strict, ignoreHistory });
  const local = checkLocalArtifacts({ dir, version });
  const { text, failed } = renderReport(analysis, local, `version ${version} / ${tag}`);
  console.log(text);
  if (jsonOut) {
    const report = {
      generatedAt: new Date().toISOString(),
      expectedVersion: version,
      tag,
      expect,
      assetSet,
      strict,
      ignoreHistory,
      state: analysis.state,
      target: analysis.target,
      requiredAssets: analysis.requiredAssets,
      history: analysis.history,
      local: { checked: local.checked, notes: local.notes, warnings: local.warnings, errors: local.errors },
      errors: analysis.errors,
      warnings: analysis.warnings,
      ok: !failed,
    };
    fs.writeFileSync(path.resolve(jsonOut), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
