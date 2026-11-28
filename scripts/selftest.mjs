#!/usr/bin/env node
/**
 * 质量工程自测入口：注册表驱动的跨层场景测试子系统。
 *
 * 用法：
 *   pnpm selftest                  # 跑全部注册场景
 *   pnpm selftest:list             # 列出目标与场景
 *   pnpm selftest --filter=self    # 只跑匹配目标
 *   pnpm selftest --json=out.json  # 额外输出机器可读报告
 *
 * 新增场景只改 scripts/selftest/registry.mjs + 一个 vitest 文件；
 * 场景标题必须以 `[场景名]` 开头，失败时按注册表给出定位提示。
 */
import { runCli } from './selftest/cli.mjs';

runCli(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`自测子系统失败：${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
