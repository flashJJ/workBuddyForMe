import { defineConfig } from 'vitest/config';

/**
 * v7.70 ENG-04：桌面端覆盖率门槛（Electron 主进程 + preload）。
 * 实测水位（2027-01-02，142 文件/825 例，范围 src/**\/*.ts）：statements/lines 82.77%、
 * branches 84.14%、functions 86.58%；阈值按「只升不降」向下取整（80/80/80/80），
 * 由 check:coverage-ratchet 防止下调。
 * preload 与 splash boot-session 等覆盖率偏低（<20%/0%），属 Electron 运行时强耦合，暂无单测覆盖。
 */
const coverage = {
  provider: 'v8' as const,
  include: ['src/**/*.ts'],
  exclude: ['src/**/*.test.ts', 'src/**/*.d.ts'],
  thresholds: {
    statements: 80,
    lines: 80,
    branches: 80,
    functions: 80,
  },
};

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Windows CI 慢机 + Turbo 并行时用例可能超过默认 5s，统一放宽避免误报
    testTimeout: 20_000,
    hookTimeout: 20_000,
    coverage,
  },
});
