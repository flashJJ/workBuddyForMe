import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { FIXTURE_PORT, FIXTURE_URL, findRepoRoot } from '../../tests/e2e/network-fixture';

/**
 * 默认 32339：低于 Linux 临时端口段（32768–60999）。
 * 高于该段的固定端口会被出站连接随机占用，导致 CI 上 bind EADDRINUSE。
 * 本机端口被占用时可设 WBFM_E2E_PORT 覆盖（CI 不需要）。
 */
const PORT = Number(process.env.WBFM_E2E_PORT ?? 32339);
const baseURL = `http://127.0.0.1:${PORT}`;
/** 每次全量运行使用独立临时数据根，天然隔离 */
const dataRoot = mkdtempSync(join(tmpdir(), 'wbfm-e2e-'));
/** v4.11 P1：联网验收场景文件（{{FIXTURE}} 在配置加载时替换为夹具地址） */
const repoRoot = findRepoRoot();
const scenarioDir = mkdtempSync(join(tmpdir(), 'wbfm-e2e-scenario-'));
const scenarioPath = join(scenarioDir, 'scenario.json');
const toolScenarios = JSON.parse(
  readFileSync(join(repoRoot, 'tests', 'scenarios', 'v4.11-tool-harness.json'), 'utf-8')
    .replaceAll('{{FIXTURE}}', FIXTURE_URL),
) as { scenarios: Record<string, unknown> };
const meetingStoryScenarios = JSON.parse(
  readFileSync(join(repoRoot, 'tests', 'scenarios', 'v7.1-meeting-story.json'), 'utf-8'),
) as { scenarios: Record<string, unknown> };
writeFileSync(scenarioPath, JSON.stringify({
  ...toolScenarios,
  scenarios: { ...toolScenarios.scenarios, ...meetingStoryScenarios.scenarios },
}), 'utf-8');
/** CI 用 next start（上游 pnpm build:web 已产出 .next），本地用 next dev 热启 */
const isCI = process.env.GITHUB_ACTIONS === 'true';
/**
 * 视觉基线手动刷新（2027-01-02）：visual.yml 的 workflow_dispatch 输入 `update_baselines`
 * 会设置 WBFM_VISUAL_UPDATE=1，让当前平台 runner 用实际截图重写快照（随后下载 artifact 人工提交）。
 * 日常/CI 运行保持默认 missing（缺基线才写入），不会覆盖已提交的基线。
 */
const updateVisualSnapshots = process.env.WBFM_VISUAL_UPDATE === '1';
const serverCmd = isCI
  ? `pnpm --filter @wbfm/web exec next start -H 127.0.0.1 -p ${PORT}`
  : `pnpm exec next dev -H 127.0.0.1 -p ${PORT} --turbopack`;

export default defineConfig({
  testDir: '../../tests/e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  // CI 共享 runner 上懒加载/滚动类断言存在偶发抖动，只保留 1 次重试；
  // 被重试吸收的用例由 scripts/e2e/report-quality.mjs 以 flaky 率/清单暴露（ENG-04，2027-01-02：2→1）。
  retries: isCI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    // CI 失败摘要读取 junit（scripts/e2e/summarize-failures.mjs）；
    // flaky 率/失败 Top/重试次数由 scripts/e2e/report-quality.mjs 读取 results.json（JSON reporter）。
    ['junit', { outputFile: 'test-results/junit.xml' }],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  outputDir: 'test-results',
  updateSnapshots: updateVisualSnapshots ? 'all' : 'missing',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: [
    {
      command: `node scripts/fixtures/web/server.mjs --port=${FIXTURE_PORT}`,
      cwd: repoRoot,
      url: `${FIXTURE_URL}/__stats`,
      reuseExistingServer: !isCI,
      timeout: 30_000,
    },
    {
      command: serverCmd,
      url: `${baseURL}/api/health`,
      reuseExistingServer: !isCI,
      timeout: 180_000,
      env: {
        ...process.env,
        WBFM_MOCK_AI: '1',
        WBFM_DATA_ROOT: dataRoot,
        // v4.11 P1：场景化 mock 与回环抓取放行仅限 E2E 服务进程
        WBFM_MOCK_SCENARIO: scenarioPath,
        WBFM_FETCH_ALLOW_PRIVATE: '1',
        ...(isCI ? {} : { WBFM_NEXT_DIST_DIR: '.next-e2e' }),
      },
    },
  ],
});
