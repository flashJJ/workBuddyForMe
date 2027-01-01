#!/usr/bin/env node
/**
 * ENG-05：基线 `--update` 人工确认保护（所有可改写基线的门禁脚本共用）。
 *
 * 规则：
 * - 交互终端（stdin.isTTY）：列出将被改写的基线与风险提示，必须输入 y/yes 才继续；
 * - 非交互环境（CI、管道、自动化）：必须显式追加 `--confirm`，否则退出 1 且不改动任何基线；
 * - CI 工作流不得出现 `--update`（scripts/check-gates.test.mjs 守护）。`--confirm` 只是
 *   本机人工复核后的显式确认，不是给 CI 用的开关。
 *
 * 用法：在脚本的 `--update` 分支开头调用
 *   confirmManualUpdate({ script: 'scripts/check-msw.mjs', targets: [BASELINE_PATH] });
 */
import fs from 'node:fs';

/**
 * 纯判定（便于自测）：返回 'confirmed'（显式 --confirm）、'prompt'（交互终端）或 'refuse'。
 */
export function decideUpdateGuard(argv, isTTY) {
  if (argv.includes('--confirm')) return 'confirmed';
  return isTTY ? 'prompt' : 'refuse';
}

/** 同步读取一行输入（仅交互 TTY 使用；非交互路径不会走到这里） */
function readLineSync() {
  const chunks = [];
  const buf = Buffer.alloc(1);
  for (;;) {
    let read = 0;
    try {
      read = fs.readSync(0, buf, 0, 1, null);
    } catch {
      read = 0;
    }
    if (read === 0) break;
    const ch = buf.toString('utf8', 0, read);
    if (ch === '\n' || ch === '\r') break;
    chunks.push(ch);
  }
  return chunks.join('').trim();
}

/**
 * 校验人工确认；不通过时直接 process.exit(1)。
 * 返回 'confirmed' 或 'prompt-confirmed'。
 */
export function confirmManualUpdate({ script, targets = [] } = {}) {
  const argv = process.argv.slice(2);
  const decision = decideUpdateGuard(argv, Boolean(process.stdin.isTTY));
  if (decision === 'confirmed') {
    console.log(
      `[manual-update-guard] ${script ?? '基线脚本'}: 检测到显式 --confirm，继续 --update（请确保已复核基线差异；CI 禁止 --update）`,
    );
    return 'confirmed';
  }
  if (decision === 'refuse') {
    console.error(`[manual-update-guard] 拒绝在非交互环境执行 --update（${script ?? '基线脚本'}）。`);
    console.error('  --update 会改写基线且只允许人工评审后下调：');
    for (const target of targets) console.error(`  - 目标基线：${target}`);
    console.error('  请在交互终端运行并手动确认；或人工复核差异后显式追加 --confirm（CI 工作流禁止使用 --update）。');
    process.exit(1);
  }
  console.error(`[manual-update-guard] ${script ?? '基线脚本'} 即将以 --update 改写基线（只允许下调/人工评审）：`);
  for (const target of targets) console.error(`  - 目标基线：${target}`);
  process.stdout.write('确认写入基线？输入 y 继续（其他任意输入取消）: ');
  const answer = readLineSync();
  if (!/^y(es)?$/i.test(answer)) {
    console.error('[manual-update-guard] 已取消，基线未改动。');
    process.exit(1);
  }
  console.error('[manual-update-guard] 已确认，继续写入基线。');
  return 'prompt-confirmed';
}
