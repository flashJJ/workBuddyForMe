#!/usr/bin/env node
/**
 * v7.70 ENG-07：发布 SBOM 生成（CycloneDX 1.5 JSON）。
 *
 * 从 `pnpm list --prod --json --depth Infinity` 的生产依赖树提取全部依赖组件（name@version 去重排序），
 * 生成 `sbom.cdx.json`（确定性 serialNumber：按版本 + 组件列表哈希生成 UUID 形式，便于 CI 比对）。
 * 默认输出 apps/desktop/release/sbom.cdx.json；由 release.yml 在发布清单之前调用，
 * 并与 SHA256SUMS.txt / build-info.json 一同作为 artifact 与草稿 Release 资产。
 *
 * 用法：
 *   node scripts/release-sbom.mjs [--out <file>] [--version <v>] [--commit <sha>] [--list-json <file>] [--timestamp <iso>]
 *   node scripts/release-sbom.mjs --check [--out <file>] [--version <v>] [--list-json <file>]
 *   node scripts/release-sbom.mjs --self-test
 */
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, 'apps', 'desktop', 'release', 'sbom.cdx.json');

function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

/** npm 名称 → purl 路径片段（scoped 包的 @ 编码为 %40）。 */
export function normalizeNpmName(name) {
  return name.startsWith('@') ? `%40${name.slice(1)}` : name;
}

export function purlFor(name, version) {
  return `pkg:npm/${normalizeNpmName(name)}@${encodeURIComponent(version)}`;
}

/** 收集生产依赖组件（遍历 pnpm list --prod 的 dependencies 树；name@version 去重排序）。 */
export function collectProdComponents(list) {
  const seen = new Map();
  const walk = (deps) => {
    if (!deps || typeof deps !== 'object') return;
    for (const [name, dep] of Object.entries(deps)) {
      const version = typeof dep === 'string' ? dep : dep?.version;
      if (typeof version !== 'string' || version.trim() === '') continue;
      const key = `${name}@${version}`;
      if (!seen.has(key)) seen.set(key, { name, version });
      if (dep && typeof dep === 'object' && dep.dependencies) walk(dep.dependencies);
    }
  };
  for (const project of Array.isArray(list) ? list : []) walk(project?.dependencies);
  return [...seen.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
}

/** 确定性 serialNumber：按应用版本 + 组件列表哈希生成 UUID 形式（同输入同结果，便于比对）。 */
export function deterministicSerial(version, components) {
  const digest = createHash('sha256')
    .update(`${version}\n${components.map((item) => `${item.name}@${item.version}`).join('\n')}`)
    .digest('hex');
  return `urn:uuid:${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
}

export function buildSbom({ version, components, commit, generatedAt, appName = 'WorkBuddyForMe' }) {
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: deterministicSerial(version, components),
    version: 1,
    metadata: {
      timestamp: generatedAt,
      tools: [{ vendor: appName, name: 'release-sbom', version }],
      component: {
        type: 'application',
        name: appName,
        version,
        ...(commit ? { properties: [{ name: 'git:commit', value: commit }] } : {}),
      },
    },
    components: components.map((item) => {
      const purl = purlFor(item.name, item.version);
      return { type: 'library', name: item.name, version: item.version, purl, 'bom-ref': purl };
    }),
  };
}

/** 对比现有 SBOM 与重新生成的期望：返回差异列表（版本/缺失/多余/版本与 purl 不一致）。 */
export function sbomDiffErrors(existing, expected) {
  const errors = [];
  if (!existing || typeof existing !== 'object') return ['现有 SBOM 不是合法对象'];
  if (existing.bomFormat !== 'CycloneDX') errors.push('bomFormat 应为 CycloneDX');
  if (existing.specVersion !== '1.5') errors.push('specVersion 应为 1.5');
  if (existing.metadata?.component?.version !== expected.metadata.component.version) {
    errors.push(`版本不一致：SBOM=${existing.metadata?.component?.version} 期望=${expected.metadata.component.version}`);
  }
  const actual = new Map((existing.components ?? []).map((item) => [`${item.name}@${item.version}`, item]));
  const want = new Map(expected.components.map((item) => [`${item.name}@${item.version}`, item]));
  for (const [key, item] of want) {
    const found = actual.get(key);
    if (!found) errors.push(`SBOM 缺少组件：${key}`);
    else if (found.purl !== item.purl) errors.push(`SBOM purl 不一致：${key}`);
  }
  for (const key of actual.keys()) {
    if (!want.has(key)) errors.push(`SBOM 多出组件：${key}`);
  }
  return errors;
}

function readPnpmProdList() {
  const command = 'pnpm list --prod --json --depth Infinity';
  const result =
    process.platform === 'win32'
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], {
          cwd: ROOT,
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
        })
      : spawnSync('pnpm', ['list', '--prod', '--json', '--depth', 'Infinity'], {
          cwd: ROOT,
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
        });
  if (result.status !== 0) {
    throw new Error(`pnpm list 失败（exit ${result.status}）：${String(result.stderr ?? '').slice(0, 300)}`);
  }
  const text = String(result.stdout ?? '').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`pnpm list 输出不是合法 JSON：${error.message}`);
  }
}

function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function selfTest() {
  const check = (condition, message) => {
    if (!condition) throw new Error(`release-sbom 自测失败：${message}`);
  };
  const sample = [
    {
      name: 'root',
      dependencies: {
        a: { version: '1.0.0', dependencies: { b: { version: '2.0.0' } } },
        '@scope/c': { version: '3.1.0' },
        dup: { version: '1.0.0', dependencies: { b: { version: '2.0.0' } } },
      },
    },
  ];
  const components = collectProdComponents(sample);
  check(components.length === 4, `应收集 4 个去重组件，实际 ${components.length}`);
  check(components.some((c) => c.name === '@scope/c' && c.version === '3.1.0'), '应包含 scoped 组件');
  check(purlFor('@scope/c', '3.1.0') === 'pkg:npm/%40scope/c@3.1.0', 'scoped purl 编码错误');
  check(purlFor('a', '1.0.0') === 'pkg:npm/a@1.0.0', 'unscoped purl 错误');
  const sbom = buildSbom({ version: '7.70.0', components, commit: 'abc1234', generatedAt: '2027-01-02T00:00:00.000Z' });
  check(sbom.bomFormat === 'CycloneDX' && sbom.specVersion === '1.5', 'SBOM 头部字段错误');
  check(sbom.components.length === 4 && sbom.components.every((c) => c['bom-ref'] === c.purl), '组件 purl/bom-ref 错误');
  check(sbom.metadata.component.version === '7.70.0', '应用组件版本错误');
  check(sbom.serialNumber === deterministicSerial('7.70.0', components), 'serialNumber 非确定性');
  check(sbom.serialNumber !== deterministicSerial('7.70.1', components), '版本变化应改变 serialNumber');
  check(sbomDiffErrors(sbom, sbom).length === 0, '相同 SBOM 应无差异');
  check(sbomDiffErrors({ ...sbom, metadata: { ...sbom.metadata, component: { ...sbom.metadata.component, version: '7.69.0' } } }, sbom)
    .some((e) => e.includes('版本不一致')), '应检出应用版本不一致');
  check(sbomDiffErrors({ ...sbom, components: sbom.components.slice(1) }, sbom).some((e) => e.includes('缺少组件')), '应检出缺失组件');
  check(sbomDiffErrors({ ...sbom, components: [...sbom.components, { name: 'x', version: '1.0.0', purl: 'pkg:npm/x@1.0.0' }] }, sbom)
    .some((e) => e.includes('多出组件')), '应检出多出组件');
  console.log('release-sbom 自测通过（依赖树收集/去重/scoped purl/确定性 serial/差异校验）');
}

function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    return;
  }
  const version = argValue('--version', JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  const out = path.resolve(argValue('--out', DEFAULT_OUT));
  const listJsonPath = argValue('--list-json', null);
  let list;
  if (listJsonPath) {
    list = JSON.parse(fs.readFileSync(path.resolve(listJsonPath), 'utf8').replace(/^\uFEFF/, ''));
  } else {
    list = readPnpmProdList();
  }
  const components = collectProdComponents(list);
  if (components.length === 0) {
    console.error('release-sbom: 未从生产依赖树收集到任何组件；检查 pnpm list --prod 输出');
    process.exit(1);
  }
  const expected = buildSbom({
    version,
    components,
    commit: argValue('--commit', gitCommit()),
    generatedAt: argValue('--timestamp', new Date().toISOString()),
  });
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(out)) {
      console.error(`release-sbom: 缺少 ${out}`);
      process.exit(1);
    }
    const existing = JSON.parse(fs.readFileSync(out, 'utf8'));
    const errors = sbomDiffErrors(existing, expected);
    if (errors.length > 0) {
      console.error('release-sbom: SBOM 校验失败');
      for (const error of errors) console.error(`  - ${error}`);
      process.exit(1);
    }
    console.log(`release-sbom: 校验通过（CycloneDX 1.5，${components.length} 个生产依赖组件，版本 ${version}）`);
    return;
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(expected, null, 2)}\n`, 'utf8');
  console.log(`release-sbom: 已写入 ${out}（CycloneDX 1.5，${components.length} 个生产依赖组件，版本 ${version}）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
