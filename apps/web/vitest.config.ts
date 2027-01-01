import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * v1.1 M5（docs/plan/archive/v1/v1.1/02 §6 覆盖率分级门禁）：
 * 早期仅对三个关键域卡 60% statements/lines（设门槛时实测：lib/server 64% /
 * features/voice 67% / features/chat 80%），其余目录只出报告不阻断。
 *
 * v7.70 ENG-04：把 src/app/api/**（344 个路由 + fixtures）纳入阈值——2027-01-02 实测
 * statements/lines 57.26%、branches 69.52%；阈值取 55/55/65。
 *
 * 2027-01-02 ENG-04 收尾：补 web 全局阈值 statements/lines 70、branches 80、functions 70。
 * 全量二次实测水位 statements/lines 70.44–70.45%、branches 81.64–81.71%、functions 72.74–72.76%
 * （733 文件 / 3585 例，含新增 API 级集成 30 例）。全部阈值由 check:coverage-ratchet 对照基线防止下调。
 */
const coverage = {
  provider: 'v8' as const,
  include: ['src/**/*.{ts,tsx}'],
  exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts'],
  thresholds: {
    statements: 70,
    lines: 70,
    branches: 80,
    functions: 70,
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
