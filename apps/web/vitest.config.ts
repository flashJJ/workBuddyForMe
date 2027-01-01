import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * v1.1 M5（docs/plan/archive/v1/v1.1/02 §6 覆盖率分级门禁）：
 * web 不设全局门槛（整体水位 56%），仅对三个关键域卡 60% statements/lines。
 * 设门槛时实测水位：lib/server 64% / features/voice 67% / features/chat 80%。
 * 其余包与其余目录只出报告不阻断。
 *
 * v7.70 ENG-04：把 src/app/api/**（344 个路由 + fixtures）纳入阈值——2027-01-02 实测
 * statements/lines 57.26%、branches 69.52%（整体水位 70.42%/81.70%）；阈值取 55/55/65，
 * 由 check:coverage-ratchet 防止下调。
 */
const coverage = {
  provider: 'v8' as const,
  include: ['src/**/*.{ts,tsx}'],
  exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts'],
  thresholds: {
    '**/src/lib/server/**': { statements: 60, lines: 60 },
    '**/src/features/chat/**': { statements: 60, lines: 60 },
    '**/src/features/voice/**': { statements: 60, lines: 60 },
    '**/src/app/api/**': { statements: 55, lines: 55, branches: 65 },
  },
};

export default defineConfig({
  resolve: {
    conditions: ['development'],
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./vitest.setup.ts'],
    // Windows CI 慢机（含 Turbo 并行）下 userEvent 交互用例偶发超过默认 5s，
    // 与断言正确性无关；放宽到 20s，避免发布流水线被环境抖动阻断。
    testTimeout: 20_000,
    hookTimeout: 20_000,
    coverage,
  },
});
