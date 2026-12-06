#!/usr/bin/env node
/**
 * 角色表现控制面门禁（v6.18）
 *
 * 目的：同一通道只允许一个写入口，避免表情/朝向/缩放再次出现「各模块自己改」。
 * 规则与所有权矩阵见 docs/wiki/avatar-control/README.md。
 *
 * 扫描 apps/web/src 下手写 .ts/.tsx（排除测试与 app/spike 工装页）：
 * - 命中直接写 Three/VRM 状态的代码时，文件必须在 allow 清单内；
 * - 否则报错 exit 1，并提示应改用的统一入口。
 *
 * 用法：
 *   node scripts/check-avatar-control.mjs             # 常规检查
 *   node scripts/check-avatar-control.mjs --self-test # 内置自测（临时目录）
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SCRIPT_DIR, '..');
const SCAN_SUBDIR = join('apps', 'web', 'src');
const IGNORED_DIRS = new Set(['node_modules', 'dist', '.next', 'coverage', 'test-results']);
const TEST_FILE = /\.(test|spec)\.(ts|tsx)$|__tests__|__mocks__/;
/** v2.0 M0 遗留工装页：非产品代码，不纳入控制面门禁 */
const EXEMPT_PREFIX = 'apps/web/src/app/spike/';

/**
 * 规则：命中即视为直接写通道；只有 allow 里的文件可以写。
 * allow 只登记「这个通道的唯一写入口」，新增例外必须写进 allow 并在 ownership 文档登记原因与到期版本。
 */
const RULES = [
  {
    id: 'face-expression',
    pattern: /(?:expressionManager|em)\s*\.\s*setValue\s*\(|\.expressionManager\b/,
    allow: ['apps/web/src/features/avatar/vrm/vrm-face-layer.ts'],
    hint: '表情/眨眼/口型统一走 VrmFaceLayer（含平滑与 speaking 闸门），不要直接操作 expressionManager。',
  },
  {
    id: 'face-morph',
    pattern: /(?:morphTargetInfluences|\binfluences)\s*\[[^\]]*\]\s*=(?!=)/,
    allow: [
      'apps/web/src/features/avatar/vrm/kk/kk-face-driver.ts',
      'apps/web/src/features/avatar/animation/morph/executor.ts',
    ],
    hint: 'morph 写入只允许 KK 驱动与动画 morph 执行器；表情类 morph 请走表情通道。',
  },
  {
    id: 'root-scale',
    pattern: /(?:\.scene\.scale\.(?:set|copy|setScalar|multiplyScalar)\s*\(|\.scene\.scale\s*=(?!=))/,
    allow: [
      'apps/web/src/features/avatar/vrm/vrm-fit.ts',
      'apps/web/src/features/avatar/vrm/overlay/vrm-squash.ts',
    ],
    hint: '根缩放只允许 fit 基准与 squash 表演倍率写；道具等派生缩放请读 propScale，不要自己改 scene.scale。',
  },
  {
    id: 'root-rotation',
    pattern: /(?:\.scene\.rotation\.(?:set|copy)\s*\(|\.scene\.rotation\.[xyz]\s*=(?!=))/,
    allow: ['apps/web/src/features/avatar/vrm/vrm-pose-layer.ts'],
    hint: '根朝向统一由 VrmPoseLayer + SceneFacing 合成；不要在别处改 rotation。',
  },
  {
    id: 'root-position',
    pattern: /(?:\.scene\.position\.(?:set|copy|setScalar)\s*\(|\.scene\.position\.[xyz]\s*=(?!=))/,
    allow: [
      'apps/web/src/features/avatar/vrm/vrm-fit.ts',
      'apps/web/src/features/avatar/vrm/vrm-pose-layer.ts',
      'apps/web/src/features/avatar/vrm/chibi/apply-chibi.ts',
      'apps/web/src/features/avatar/vrm/overlay/stage/stage-move.ts',
    ],
    hint: '根位移只允许 fit/chibi 基准与 pose 层叠加；走位请走 stage-move。',
  },
  {
    id: 'root-quaternion',
    pattern: /(?:\.scene\.quaternion\s*=(?!=)|\.scene\.quaternion\.(?:set|copy|slerp|multiply)\s*\()/,
    allow: ['apps/web/src/features/avatar/vrm/vrm-pose-layer.ts'],
    hint: '根四元数属朝向通道，统一由 VrmPoseLayer 写；不要绕过 rotation/Euler 约定。',
  },
];

function isCommentLine(line) {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('*/');
}

/** 只保留代码部分，避免注释里的示例触发门禁 */
function codePart(line) {
  if (isCommentLine(line)) return '';
  return line.replace(/\/\/.*$/, '');
}

function isExempt(rel) {
  return rel.startsWith(EXEMPT_PREFIX);
}

function collect(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) collect(full, acc);
    else if (/\.(ts|tsx)$/.test(entry) && !TEST_FILE.test(full)) acc.push(full);
  }
  return acc;
}

/**
 * 执行检查。
 * @param {string} root 仓库根
 * @returns {{ scanned: number, violations: Array<{rule:any, rel:string, line:number, text:string}> }}
 */
export function scan(root) {
  const files = collect(join(root, SCAN_SUBDIR));
  const violations = [];
  let scanned = 0;
  for (const file of files) {
    const rel = relative(root, file).split('\\').join('/');
    if (isExempt(rel)) continue;
    scanned += 1;
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    for (const rule of RULES) {
      if (rule.allow.includes(rel)) continue;
      lines.forEach((line, index) => {
        const code = codePart(line);
        if (code && rule.pattern.test(code)) {
          violations.push({ rule, rel, line: index + 1, text: line.trim() });
        }
      });
    }
  }
  return { scanned, violations };
}

function report({ scanned, violations }) {
  if (violations.length === 0) {
    console.log(`[avatar-control] OK：${scanned} 个文件，${RULES.length} 条通道规则全部通过。`);
    return 0;
  }
  console.error(`[avatar-control] 发现 ${violations.length} 处直接写控制面：\n`);
  for (const item of violations) {
    console.error(`✖ ${item.rule.id}  ${item.rel}:${item.line}`);
    console.error(`  ${item.text}`);
    console.error(`  → ${item.rule.hint}\n`);
  }
  console.error('所有权矩阵：docs/wiki/avatar-control/README.md');
  return 1;
}

function selfTest() {
  const temp = mkdtempSync(join(tmpdir(), 'wbfm-avatar-control-'));
  try {
    const src = join(temp, SCAN_SUBDIR);
    const write = (rel, content) => {
      const file = join(src, rel);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${content}\n`);
    };
    // 合法：唯一写入口
    write('features/avatar/vrm/vrm-face-layer.ts', "em.setValue('aa', 1);");
    write('features/avatar/vrm/vrm-fit.ts', 'vrm.scene.scale.set(1, 1, 1);');
    write('features/avatar/vrm/vrm-pose-layer.ts', 'vrm.scene.rotation.y = 1;');
    // 非法：绕过写入口
    write('features/avatar/vrm/other.ts', "vrm.expressionManager.setValue('aa', 1);");
    write('features/avatar/vrm/other2.ts', 'vrm.scene.scale.setScalar(2);');
    write('features/avatar/vrm/other3.ts', 'vrm.scene.rotation.set(0, 1, 0);');
    write('features/avatar/vrm/other4.ts', 'target.influences[index] = 1;');
    // 注释与 spike 不应命中
    write('features/avatar/vrm/comment.ts', '// vrm.scene.scale.setScalar(2)\nconst ok = 1;');
    write(join('app', 'spike', 'demo.ts'), "vrm.expressionManager.setValue('aa', 1);");

    const result = scan(temp);
    const ids = result.violations.map((item) => `${item.rel}:${item.rule.id}`);
    const expected = [
      'apps/web/src/features/avatar/vrm/other.ts:face-expression',
      'apps/web/src/features/avatar/vrm/other2.ts:root-scale',
      'apps/web/src/features/avatar/vrm/other3.ts:root-rotation',
      'apps/web/src/features/avatar/vrm/other4.ts:face-morph',
    ];
    if (ids.length !== expected.length || expected.some((item) => !ids.includes(item))) {
      throw new Error(`自测失败：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(ids)}`);
    }
    if (result.scanned !== 8) throw new Error(`自测失败：期望扫描 8 个文件，实际 ${result.scanned}`);
    console.log('check-avatar-control 自测通过（写入口放行 + 越权命中 + 注释/spike 忽略）');
    return 0;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv.includes('--self-test')) {
  selfTest();
} else {
  process.exit(report(scan(ROOT)));
}
