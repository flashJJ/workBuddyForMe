import { defineConfig } from 'vitest/config';

/**
 * v7.70 ENG-04：motion 包覆盖率门槛（此前 test:unit 带 --coverage 但无配置/无阈值）。
 * 实测水位（2027-01-02，4 文件/15 例，include src/**\/*.ts）：statements/lines 99.83%、
 * branches 88.88%、functions 89.65%；阈值按「只升不降」向下取整（95/95/80/85），
 * 由 check:coverage-ratchet 防止下调。
 */
const coverage = {
  provider: 'v8' as const,
  include: ['src/**/*.ts'],
  exclude: ['src/**/*.test.ts', 'src/**/*.d.ts'],
  thresholds: {
    statements: 95,
    lines: 95,
    branches: 80,
    functions: 85,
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
