/**
 * Nightly 变异测试（质量工程专项 E）：可靠性域热点文件。
 * 只有 Nightly 跑；break: 40 已在本机/手动 `pnpm mutate:reliability` 生效（得分低于 40 退出非零）。
 * Nightly 步骤当前 continue-on-error 仅作观察并写 Job Summary（见 nightly.yml），
 * 得分趋势稳定后再评估转阻断或按 ratchet 收紧。此处注释与 thresholds 保持一致（2027-01-02 ENG-04 修正）。
 */
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'pnpm',
  testRunner: 'vitest',
  vitest: {
    configFile: 'stryker.vitest.config.ts',
  },
  mutate: [
    'packages/core/src/flow/reliability/compensation-service.ts',
    'packages/core/src/flow/reliability/failure-classifier.ts',
    'packages/core/src/flow/reliability/retention-service.ts',
    'packages/core/src/flow/reliability/run-replay-service.ts',
    'packages/core/src/flow/reliability/run-snapshot.ts',
    'packages/core/src/flow/reliability/runtime-health-service.ts',
  ],
  reporters: ['clear-text', 'progress', 'json', 'html'],
  jsonReporter: { fileName: 'reports/mutation/reliability.json' },
  htmlReporter: { fileName: 'reports/mutation/reliability.html' },
  coverageAnalysis: 'perTest',
  concurrency: 2,
  timeoutMS: 60_000,
  thresholds: { high: 80, low: 40, break: 40 },
  // 沙箱只保留运行可靠性测试所需源码：apps/docs/blog/tests 与依赖目录一律不复制
  ignorePatterns: [
    '**/node_modules',
    '**/dist',
    '**/.next',
    '**/coverage',
    '.git',
    '.tmp',
    '.turbo',
    'apps',
    'docs',
    'blog',
    'tests',
    'resources',
    'release',
    'test-results',
    'reports',
    '**/*.md',
  ],
  tempDirName: '.stryker-tmp',
  cleanTempDir: true,
};
