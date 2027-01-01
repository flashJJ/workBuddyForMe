import { defineConfig } from 'vitest/config';

/**
 * v7.70 ENG-04：shared 契约包覆盖率门槛（schemas/constants/types/utils/i18n）。
 * 实测水位（2027-01-02，143 文件/1053 例）：statements/lines 97.12%、branches 84.9%、functions 90.93%；
 * 阈值按「只升不降」向下取整（95/95/80/85），由 check:coverage-ratchet 防止下调。
 */
const coverage = {
  provider: 'v8' as const,
  include: ['src/**/*.{ts,tsx}'],
  exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts'],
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
