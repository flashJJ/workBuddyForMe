/**
 * v6.13 M1：素材许可覆盖检查。
 *
 * 资产目录是唯一事实：随包分发的模型 / 道具 / 音乐必须在 `ASSETS-LICENSE.md`
 * 中逐条登记（文件名出现即可）。新增资产忘记登记时在 check:assets 阶段失败。
 *
 * 用法：node scripts/assets/check-licenses.mjs
 * 退出码：0 通过；1 有未登记资产或清单文件缺失。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LICENSE = path.join(ROOT, 'ASSETS-LICENSE.md');

/** 需要逐文件登记的资产目录与扩展名 */
const SCOPES = [
  { dir: 'apps/web/public/vrm/models', ext: /\.(vrm|glb)$/i, label: '内置 VRM' },
  { dir: 'apps/web/public/props', ext: /\.glb$/i, label: '道具 GLB' },
  { dir: 'apps/web/public/audio/music', ext: /\.(mp3|ogg|wav)$/i, label: '背景音乐' },
  { dir: 'apps/web/public/motions/booth', ext: /\.vrma$/i, label: '内置 VRMA（BOOTH CC0）' },
  { dir: 'apps/web/public/motions/original', ext: /\.vrma$/i, label: '内置 VRMA（原创 CC0）' },
];

function main() {
  if (!fs.existsSync(LICENSE)) {
    console.error(`FAIL：缺少素材许可清单 ${path.relative(ROOT, LICENSE)}`);
    process.exit(1);
  }
  const text = fs.readFileSync(LICENSE, 'utf8');
  const missing = [];
  const counts = [];

  for (const scope of SCOPES) {
    const dir = path.join(ROOT, scope.dir);
    if (!fs.existsSync(dir)) {
      counts.push(`${scope.label}：目录不存在，跳过`);
      continue;
    }
    const files = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && scope.ext.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    counts.push(`${scope.label}：${files.length} 个文件`);
    for (const file of files) {
      if (!text.includes(file)) missing.push(`${scope.dir}/${file}`);
    }
  }

  console.log('素材许可覆盖检查');
  console.log(`清单：${path.relative(ROOT, LICENSE)}`);
  for (const line of counts) console.log(`  ${line}`);

  if (missing.length > 0) {
    console.error(`\nFAIL：${missing.length} 个资产未在 ASSETS-LICENSE.md 登记`);
    for (const file of missing) console.error(`  - ${file}`);
    process.exit(1);
  }
  console.log('\nPASS：随包资产均已在 ASSETS-LICENSE.md 登记');
}

main();
