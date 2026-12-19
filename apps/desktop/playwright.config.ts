import path from 'node:path';
import { defineConfig, type ReporterDescription } from '@playwright/test';
import { FIXTURE_PORT, FIXTURE_URL, REPO_ROOT } from './e2e/network-fixture';

// v7.10 Task 7（P2-6）：设置 WBFM_PLAYWRIGHT_JSON_REPORT（相对仓库根）时额外输出原始 JSON 报告
const jsonReport = process.env.WBFM_PLAYWRIGHT_JSON_REPORT;
const reporters: ReporterDescription[] = [['list']];
if (jsonReport) {
  reporters.push(['json', { outputFile: path.resolve(REPO_ROOT, jsonReport) }]);
}
reporters.push(['html', { outputFolder: 'playwright-report', open: 'never' }]);

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: reporters,
  outputDir: 'test-results',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // v4.11 P1-3：联网冒烟用 Fake Web；Electron 子进程的场景 env 由规格注入
  webServer: {
    command: `node scripts/fixtures/web/server.mjs --port=${FIXTURE_PORT}`,
    cwd: REPO_ROOT,
    url: `${FIXTURE_URL}/__stats`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
