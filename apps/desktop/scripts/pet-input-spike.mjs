/**
 * v5.7 M7 键入钩子 spike（手动验收用）。
 *
 * 用法：node apps/desktop/scripts/pet-input-spike.mjs [--seconds=5]
 * 输出：模块加载结果、平台/架构、按键计数、CPU 时间差。
 * 通过：退出码 0 且能打印加载路径；失败：退出码 1（应用内会静默降级）。
 */
import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(import.meta.url);
const secondsArg = process.argv.find((arg) => arg.startsWith('--seconds='));
const seconds = Math.max(1, Number(secondsArg?.split('=')[1] ?? 5) || 5);

console.log(`[spike] platform=${process.platform} arch=${process.arch} node=${process.versions.node}`);
let mod;
try {
  mod = require('uiohook-napi');
  console.log(`[spike] loaded: ${require.resolve('uiohook-napi')}`);
} catch (error) {
  console.error('[spike] FAILED to load uiohook-napi:', error);
  process.exit(1);
}

const hook = mod?.uIOhook;
if (!hook || typeof hook.start !== 'function') {
  console.error('[spike] FAILED: uiohook-napi 模块结构不符');
  process.exit(1);
}

let keydowns = 0;
const onKey = () => {
  keydowns += 1;
};
hook.on('keydown', onKey);
const cpuBefore = process.cpuUsage();
const startedAt = Date.now();
hook.start();

setTimeout(() => {
  try {
    hook.stop();
    hook.off('keydown', onKey);
  } catch (error) {
    console.error('[spike] stop failed:', error);
  }
  const cpu = process.cpuUsage(cpuBefore);
  const elapsedMs = Date.now() - startedAt;
  const cpuMs = (cpu.user + cpu.system) / 1000;
  console.log(
    `[spike] ok elapsed=${elapsedMs}ms keydowns=${keydowns} cpu=${cpuMs.toFixed(1)}ms (${(
      (cpuMs / elapsedMs) * 100
    ).toFixed(2)}%)`,
  );
  console.log('[spike] 人工验收：打包态加载 / 4h CPU / Defender / 反作弊暂停 / 卸载残留');
  process.exit(0);
}, seconds * 1000);
