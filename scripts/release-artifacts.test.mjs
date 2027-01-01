import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const SBOM = path.join(DIR, 'release-sbom.mjs');
const MANIFEST = path.join(DIR, 'release-manifest.mjs');

function run(script, args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: 'utf8' });
}

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

test('release-sbom：按生产依赖树生成 CycloneDX 1.5、确定性 serial，并可 --check 复核', () => {
  const dir = tmpDir('wbfm-sbom-');
  try {
    const listPath = path.join(dir, 'list.json');
    fs.writeFileSync(
      listPath,
      JSON.stringify([
        {
          name: 'root',
          dependencies: {
            a: { version: '1.0.0', dependencies: { b: { version: '2.0.0' } } },
            '@scope/c': { version: '3.1.0' },
          },
        },
      ]),
      'utf8',
    );
    const out = path.join(dir, 'sbom.cdx.json');
    const baseArgs = ['--list-json', listPath, '--out', out, '--version', '1.2.3', '--commit', 'deadbeef', '--timestamp', '2027-01-02T00:00:00.000Z'];
    const generated = run(SBOM, baseArgs);
    assert.equal(generated.status, 0, generated.stderr);
    const sbom = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(sbom.bomFormat, 'CycloneDX');
    assert.equal(sbom.specVersion, '1.5');
    assert.equal(sbom.metadata.component.version, '1.2.3');
    assert.deepEqual(
      sbom.components.map((c) => `${c.name}@${c.version}`),
      ['@scope/c@3.1.0', 'a@1.0.0', 'b@2.0.0'],
    );
    assert.equal(sbom.components[0].purl, 'pkg:npm/%40scope/c@3.1.0');
    assert.match(sbom.serialNumber, /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

    // 同输入再次生成的 serial 必须一致
    const second = path.join(dir, 'sbom2.cdx.json');
    const again = run(SBOM, [...baseArgs.slice(0, 2), '--out', second, ...baseArgs.slice(4)]);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(JSON.parse(fs.readFileSync(second, 'utf8')).serialNumber, sbom.serialNumber);

    const checked = run(SBOM, ['--check', '--list-json', listPath, '--out', out, '--version', '1.2.3']);
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, /校验通过（CycloneDX 1\.5，3 个生产依赖组件，版本 1\.2\.3）/);

    const tampered = JSON.parse(fs.readFileSync(out, 'utf8'));
    tampered.components.push({ type: 'library', name: 'evil', version: '9.9.9', purl: 'pkg:npm/evil@9.9.9', 'bom-ref': 'pkg:npm/evil@9.9.9' });
    fs.writeFileSync(out, JSON.stringify(tampered), 'utf8');
    const failed = run(SBOM, ['--check', '--list-json', listPath, '--out', out, '--version', '1.2.3']);
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /SBOM 多出组件：evil@9\.9\.9/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('release-manifest：生成 SHA256SUMS.txt + build-info.json，--check 复核哈希并检出篡改', () => {
  const dir = tmpDir('wbfm-manifest-');
  try {
    const exeName = 'WorkBuddyForMe-Setup-1.2.3.exe';
    const ymlName = 'latest.yml';
    fs.writeFileSync(path.join(dir, exeName), 'installer-bytes', 'utf8');
    fs.writeFileSync(path.join(dir, ymlName), 'version: 1.2.3\n', 'utf8');

    const generated = run(MANIFEST, ['--dir', dir, '--version', '1.2.3']);
    assert.equal(generated.status, 0, generated.stderr);
    const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/).sort();
    assert.deepEqual(sums, [
      `${sha256('installer-bytes')}  ${exeName}`,
      `${sha256('version: 1.2.3\n')}  ${ymlName}`,
    ].sort());
    const info = JSON.parse(fs.readFileSync(path.join(dir, 'build-info.json'), 'utf8'));
    assert.equal(info.app, 'WorkBuddyForMe');
    assert.equal(info.version, '1.2.3');
    assert.deepEqual(
      info.files.map((f) => f.name).sort(),
      [exeName, ymlName].sort(),
    );
    assert.equal(info.files.find((f) => f.name === exeName).sha256, sha256('installer-bytes'));

    const checked = run(MANIFEST, ['--check', '--dir', dir, '--version', '1.2.3']);
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, /校验通过 2 个产物（1\.2\.3）/);

    // 篡改产物 → 哈希不一致
    fs.writeFileSync(path.join(dir, exeName), 'tampered-installer', 'utf8');
    const tampered = run(MANIFEST, ['--check', '--dir', dir, '--version', '1.2.3']);
    assert.notEqual(tampered.status, 0);
    assert.match(tampered.stderr, new RegExp(`哈希不一致：${exeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));

    // 版本不符 → 校验失败
    const wrongVersion = run(MANIFEST, ['--check', '--dir', dir, '--version', '9.9.9']);
    assert.notEqual(wrongVersion.status, 0);
    assert.match(wrongVersion.stderr, /版本不一致/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
