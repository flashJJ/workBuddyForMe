import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const SCRIPT = path.join(DIR, 'release-reconcile.mjs');
const VERSION = '7.71.0';
const TAG = `v${VERSION}`;

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
}

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function assetNames(version = VERSION, full = true) {
  const exe = `WorkBuddyForMe-Setup-${version}.exe`;
  const core = [exe, `${exe}.blockmap`, 'latest.yml'];
  return full ? [...core, 'SHA256SUMS.txt', 'build-info.json', 'sbom.cdx.json'] : core;
}

function release(overrides = {}) {
  const version = overrides.version ?? VERSION;
  return {
    tagName: overrides.tagName ?? `v${version}`,
    isDraft: overrides.isDraft ?? false,
    isPrerelease: false,
    publishedAt: overrides.publishedAt ?? '2027-01-02T00:00:00Z',
    assets: (overrides.assets ?? assetNames(version, true)).map((name) => ({ name, size: 10 })),
  };
}

function writeReleases(dir, releases) {
  const file = path.join(dir, 'releases.json');
  fs.writeFileSync(file, JSON.stringify(releases), 'utf8');
  return file;
}

function writeLocalArtifacts(dir, version = VERSION) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'latest.yml'), `version: ${version}\npath: WorkBuddyForMe-Setup-${version}.exe\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ version }), 'utf8');
  fs.writeFileSync(
    path.join(dir, 'sbom.cdx.json'),
    JSON.stringify({ metadata: { component: { version } } }),
    'utf8',
  );
}

test('干净已发布 Release（full 资产 + 本地版本一致）→ PASS 且 JSON ok', () => {
  const dir = tmpDir('wbfm-reconcile-clean-');
  try {
    const releases = writeReleases(dir, [release()]);
    const artifactDir = path.join(dir, 'release');
    writeLocalArtifacts(artifactDir);
    const jsonOut = path.join(dir, 'reconcile.json');
    const result = run([
      '--releases', releases, '--version', VERSION, '--expect', 'published',
      '--assets', 'full', '--dir', artifactDir, '--json-out', jsonOut, '--strict',
    ]);
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /release-reconcile: PASS/);
    assert.match(result.stdout, /状态=published/);
    const report = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
    assert.equal(report.ok, true);
    assert.equal(report.state, 'published');
    assert.equal(report.target.assets.length, 6);
    assert.deepEqual(report.history.untagged, []);
    assert.equal(report.local.checked, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('draft 期望：draft 通过；期望 published 时失败', () => {
  const dir = tmpDir('wbfm-reconcile-draft-');
  try {
    const releases = writeReleases(dir, [release({ isDraft: true })]);
    const missingDir = path.join(dir, 'no-release-dir');
    const ok = run([
      '--releases', releases, '--version', VERSION, '--expect', 'draft',
      '--assets', 'full', '--dir', missingDir,
    ]);
    assert.equal(ok.status, 0, ok.stdout);
    assert.match(ok.stdout, /状态=draft/);
    assert.match(ok.stdout, /本地发布产物目录不存在/);

    const mismatch = run([
      '--releases', releases, '--version', VERSION, '--expect', 'published',
      '--assets', 'full', '--dir', missingDir,
    ]);
    assert.equal(mismatch.status, 1);
    assert.match(mismatch.stdout, /与期望 published 不一致/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('缺失必需资产（full 资产集）→ 失败并列出缺失项', () => {
  const dir = tmpDir('wbfm-reconcile-assets-');
  try {
    const assets = assetNames(VERSION, true).filter((name) => name !== 'sbom.cdx.json');
    const releases = writeReleases(dir, [release({ assets })]);
    const result = run([
      '--releases', releases, '--version', VERSION, '--expect', 'published',
      '--assets', 'full', '--dir', path.join(dir, 'none'),
    ]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /缺少资产：sbom\.cdx\.json/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('历史异常：untagged 为 error，旧版本乱序发布为 warning；ignore-history 跳过；strict 把 warning 升级为失败', () => {
  const dir = tmpDir('wbfm-reconcile-history-');
  try {
    const withUntagged = writeReleases(dir, [
      release({ tagName: 'untagged-abc', isDraft: false, assets: assetNames('7.34.0', false), publishedAt: '2027-01-02T01:00:00Z' }),
      release({ tagName: 'v7.70.0', version: '7.70.0', publishedAt: '2027-01-02T01:00:00Z', assets: assetNames('7.70.0', false) }),
      release(),
    ]);
    const args = ['--version', VERSION, '--expect', 'published', '--assets', 'full', '--dir', path.join(dir, 'none')];
    const normal = run(['--releases', withUntagged, ...args]);
    assert.equal(normal.status, 1, normal.stdout);
    assert.match(normal.stdout, /存在 untagged Release/);
    assert.match(normal.stdout, /旧版本在 v7\.71\.0 之后才发布/);
    assert.match(normal.stdout, /按语义版本最新为 v7\.71\.0/);

    const ignored = run(['--releases', withUntagged, ...args, '--ignore-history']);
    assert.equal(ignored.status, 0, ignored.stdout);
    assert.doesNotMatch(ignored.stdout, /untagged Release/);
    assert.doesNotMatch(ignored.stdout, /旧版本在 v7\.71\.0 之后才发布/);

    // 只有乱序发布（无 untagged）：默认通过（warning），strict 失败
    const outOfOrderOnly = writeReleases(dir, [
      release({ tagName: 'v7.70.0', version: '7.70.0', publishedAt: '2027-01-02T01:00:00Z', assets: assetNames('7.70.0', false) }),
      release(),
    ]);
    const warnOnly = run(['--releases', outOfOrderOnly, ...args]);
    assert.equal(warnOnly.status, 0, warnOnly.stdout);
    assert.match(warnOnly.stdout, /旧版本在 v7\.71\.0 之后才发布/);
    const strict = run(['--releases', outOfOrderOnly, ...args, '--strict']);
    assert.equal(strict.status, 1);
    assert.match(strict.stdout, /\[strict\]/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('本地产物版本漂移 → 失败；历史 7.70.0 仅三件套用 --assets core 通过并提示校验资产缺失', () => {
  const dir = tmpDir('wbfm-reconcile-local-');
  try {
    const releases = writeReleases(dir, [release({
      version: '7.70.0',
      tagName: 'v7.70.0',
      assets: assetNames('7.70.0', false),
    })]);
    const artifactDir = path.join(dir, 'release');
    writeLocalArtifacts(artifactDir, '7.70.0');
    const core = run([
      '--releases', releases, '--version', '7.70.0', '--expect', 'published',
      '--assets', 'core', '--dir', artifactDir,
    ]);
    assert.equal(core.status, 0, core.stdout);
    assert.match(core.stdout, /未包含校验\/SBOM 资产/);

    const full = run([
      '--releases', releases, '--version', '7.70.0', '--expect', 'published',
      '--assets', 'full', '--dir', artifactDir,
    ]);
    assert.equal(full.status, 1);
    assert.match(full.stdout, /缺少资产：SHA256SUMS\.txt/);

    const drifted = writeReleases(dir, [release()]);
    writeLocalArtifacts(artifactDir, '7.70.9');
    const mismatch = run([
      '--releases', drifted, '--version', VERSION, '--expect', 'published',
      '--assets', 'full', '--dir', artifactDir,
    ]);
    assert.equal(mismatch.status, 1);
    assert.match(mismatch.stdout, /latest\.yml 版本 7\.70\.9 与 package\.json 7\.71\.0 不一致/);
    assert.match(mismatch.stdout, /build-info\.json 版本 7\.70\.9/);
    assert.match(mismatch.stdout, /sbom\.cdx\.json 版本 7\.70\.9/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--self-test 通过', () => {
  const result = run(['--self-test']);
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  assert.match(result.stdout, /release-reconcile 自测通过/);
});

test('Windows 编码兼容：UTF-8 BOM 与 UTF-16LE 的 releases.json 均可读取', () => {
  const dir = tmpDir('wbfm-reconcile-bom-');
  try {
    const payload = JSON.stringify([release()]);
    const bomPath = path.join(dir, 'releases-bom.json');
    fs.writeFileSync(bomPath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(payload, 'utf8')]));
    const bomResult = run([
      '--releases', bomPath, '--version', VERSION, '--expect', 'published',
      '--assets', 'full', '--dir', path.join(dir, 'none'),
    ]);
    assert.equal(bomResult.status, 0, `${bomResult.stdout}${bomResult.stderr}`);
    assert.match(bomResult.stdout, /release-reconcile: PASS/);

    const utf16Path = path.join(dir, 'releases-utf16.json');
    fs.writeFileSync(utf16Path, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(payload, 'utf16le')]));
    const utf16Result = run([
      '--releases', utf16Path, '--version', VERSION, '--expect', 'published',
      '--assets', 'full', '--dir', path.join(dir, 'none'),
    ]);
    assert.equal(utf16Result.status, 0, `${utf16Result.stdout}${utf16Result.stderr}`);
    assert.match(utf16Result.stdout, /release-reconcile: PASS/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
