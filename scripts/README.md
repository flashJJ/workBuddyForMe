# scripts/ 脚本总索引

> v7.36 P1-2：说明 `scripts/` 下脚本的职责、门禁接线与维护边界。
> 新增、改名或下线脚本时，请同步更新本索引与 `package.json`；门禁/基线类改动后运行对应 `--self-test`（如支持）并执行完整验证。

## 1. 门禁脚本（`pnpm check` 链）

`pnpm check` 依次执行 `typecheck`、`lint` 与以下脚本：

| `pnpm` 命令 | 脚本 | 职责 | 维护注意 |
|---|---|---|---|
| `check:lines` | `scripts/check-file-lines.mjs` | 文件行数门禁：手写 `.ts/.tsx` ≤300 行，≥260 行预警；白名单 `maxLines` 超限/reviewBy 逾期/陈旧条目阻断（ENG-05） | 白名单在 `scripts/.lines-whitelist.json`，须写到期版本；只减不增；续期须评审并更新 reviewBy |
| `check:capability-manifest` | `scripts/check-capability-manifest.mjs` | 能力清单单一真源与设置/schema 对齐校验 | 修改 `packages/shared/src/capabilities` 后必须通过 |
| `check:avatar-control` | `scripts/check-avatar-control.mjs` | 角色表现控制面门禁（分层/依赖边界） | 涉及 FOCUS/SPEAKER/SPEECH 与舞台控制时先读控制面契约 |
| `check:structure` | `scripts/check-structure.mjs` | 结构门禁：目录预算 ≤12、feature 入口、禁止跨域深引用；`legacyDirs` reviewBy 逾期/已回落陈旧条目阻断（ENG-05） | 存量目录登记在 `scripts/.structure-baseline.json`，到期须复核；续期须评审并更新 reviewBy |
| `check:cycles` | `scripts/check-cycles.mjs` | 循环依赖门禁（SCC 检查 + `docs/architecture.md §10.6` 表格漂移） | 陈旧环基线登记在 `scripts/.cycles-baseline.json`，须随拆环下调；拆环/增环后同步 §10.6 的标题数量与表格（id + 规模） |
| `check:core-domains` | `scripts/check-core-domains.mjs` | core 运行时域依赖门禁（域边/SCC；存量冻结、新边登记与分层允许矩阵；矩阵评审记录与存量违规债务到期阻断） | 基线在 `scripts/.core-domain-deps-baseline.json`（`legacyEdges`/`exceptions`/`legacyMatrixExceptions`），分层在 `scripts/.core-domain-layers.json`（`layers` + `review` 评审记录，`reviewBy` 到期阻断）；新边须登记 reason/reviewBy，低层→高层还须 `matrixException:true` 并评审；存量违规边逐条登记 reason+reviewBy（当前 23 条，到期 7.80）；`--update` 保留例外与已评审债务，仅剔除已消失边 |
| `check:reference-coverage` | `scripts/check-reference-coverage.mjs` | shared 契约引用字段登记、清理覆盖与备份归一映射门禁 | 字段登记在 `scripts/.reference-registry.json`；新增引用字段须登记 cleanup 组（真实导出+测试）或显式非持久化分类；cleanup 组还须有 `backup`（恢复流程实际调用的归一函数+`backupTests`）或 `backupNote` 保留理由 |
| `check:db-binding-columns` | `scripts/check-db-binding-columns.mjs` | 原生 SQL 绑定列扫描门禁（ARC-01）：扫描 `packages/core`、`packages/database`、`apps/web` 生产代码 SQL 字符串中的绑定类列，要求登记 cleanup 组或 `nonBinding` 理由；未登记/陈旧/未知组失败 | 登记在 `scripts/.reference-registry.json` 的 `dbScan.columns`（当前 11 列：10 cleanup 组 + `provider_id` 非绑定豁免）；`--list` 查看命中，`--self-test` 覆盖提取/未登记/陈旧/未知组/测试文件排除 |
| `check:feature-deps` | `scripts/check-feature-deps.mjs` | web feature 依赖矩阵与允许环门禁（矩阵外未登记新依赖失败；存量基线只减不增；`docs/architecture.md §10.2` 矩阵/允许环表漂移、未登记或失效的 feature 级 SCC 环失败） | 允许矩阵、理由与允许环在 `scripts/.feature-deps-allow.json`（`rows`/`reasons`/`cycles`）；实际 82 对已全部登记，临时冻结在 `scripts/.feature-deps-baseline.json`（带 reviewBy）；改矩阵或环后运行 `--write-doc` 同步文档矩阵与允许环表 |
| `check:route-db` | `scripts/check-route-db.mjs` | 应用层路由直连 database/仓储 + 运行时内部访问门禁（新增直连失败；存量只减不增；路由不得访问 `flowTriggers.watcher`/`flowSchedules.scheduler` 等，`/api/testing/` 除外） | 基线在 `scripts/.route-db-baseline.json`（reviewBy 7.72）；新逻辑走 core 服务（参考 `flows/[id]`、`agent/runs`、`voice/settings` 首批迁移），迁移后 `--update` 下调基线；删除工作流用 `flowTriggers.deleteWorkflow` |
| `check:runtime-dedupe` | `scripts/check-runtime-dedupe.mjs` | 构建后运行时去重/包体预算门禁（ARC-05）：dist 不得内联 zod；客户端含 zod runtime 的 chunk ≤1 且总字节 ≤96KB；无产物时 SKIP | 预算在 `scripts/.bundle-runtime-budget.json`；`apps/web/scripts/build.mjs` 构建成功后强制执行；tsup 的 `external` 必须含 `zod`（shared/core/motion/sandbox） |
| `check:web-bundle-budget` | `scripts/check-web-bundle-budget.mjs` | 构建后 Web 首屏路由包体预算（ARC-06）：按 `app-build-manifest.json` 汇总受控路由初始 chunk 总字节并对比预算；无产物 SKIP | 预算在 `scripts/.web-bundle-budget.json`；`build.mjs` 与 `pnpm check` 执行；调高预算须评审并写明理由 |
| `check:msw` | `scripts/check-msw.mjs` | 测试网络 mock 门禁（MSW 收敛） | 路径与次数登记在 `scripts/.msw-baseline.json`，只减不增；迁移测试后人工复核并用 `--update --confirm`（交互终端 `--update` 输入 `y`）下调；`--update` 受 manual-update-guard 保护 |
| `check:ascii` | `scripts/check-ascii-width.mjs` | Markdown 框图宽度与渲染对齐检查 | 文档图表优先 Mermaid，避免新增中文 ASCII 框图 |
| `check:knowledge` | `scripts/knowledge/knowledge-index.mjs check` | 文档知识索引覆盖与一致性检查（`docs/knowledge/index.json`、`map.md`） | 新增/修改 `docs/**/*.md` 后走 `expand` → 补元数据 → `refresh` → `build` → `check` |
| `check:doc-links` | `scripts/check-doc-links.mjs` | 文档本地链接坏链检查（支持基线） | 坏链基线在 `scripts/.doc-links-baseline.json`；不要顺手放宽基线 |
| `check:docs-facts` | `scripts/check-docs-facts.mjs` | 文档事实源漂移门禁（ENG-08）：README 版本/发行说明/证据/Node/**技术栈版本（与 package.json 对齐）**/compat-matrix 环境声明、development 远程分工与支持矩阵（Node 22/macOS 已纳入 CI）、workflow 文件与 job 登记 + **关键步骤命令/动作（`REQUIRED_WORKFLOW_STEPS`）**、README 测试命令存在性、verify:local 脚本链；支持 `--self-test` | 事实随版本升级/升级技术栈依赖/新增或改名 job/删除或降级关键步骤/远程或支持矩阵调整同步更新 README 与 `docs/development.md`；公开副本同样校验 README 侧事实与 workflow 步骤 |
| `check:eslint-budget` | `scripts/check-eslint-budget.mjs` | ESLint warning 预算门禁（ENG-05）：每个 workspace 包 lint 脚本必须带 `--max-warnings <预算>` 且与预算文件一致；只减不增 | 预算在 `scripts/.eslint-warning-budget.json`（当前合计 68：web 68，其余 9 包 0；2027-01-02 第二轮清理后 core/shared/desktop/database/ai 全部清零）；收紧 warning 后同步下调，提高预算须评审说明；`--list` 查看各包脚本与预算 |
| `check:coverage-ratchet` | `scripts/check-coverage-ratchet.mjs` | 覆盖率阈值 ratchet 门禁（ENG-04）：vitest `thresholds` 必须 >= `scripts/.coverage-baseline.json` 基线、配置新增阈值须登记基线、登记包 `test:unit` 必须带 `--coverage`、基线/配置不得陈旧；不支持 `--update` | 基线在 `scripts/.coverage-baseline.json`（9 包：web 全局 70/70/80/70 + 关键域 60% + `src/app/api/**` 55/55/65；core/config/database/ai/voice 70%，tool-result-compact 95%；desktop 80/80/80/80；shared 与 motion 95/95/80/85）；提高阈值须同步改 vitest 配置与基线；禁止下调；`--list` 查看各包阈值 |
| `check:repo-health` | `scripts/repo-health-check.mjs check` | 仓库健康检查：跟踪文件/体积/大文件预算与本地缓存统计 | 策略在 `scripts/.repo-health-policy.json`；默认只读，不删除文件 |
| `check:agent-context` | `scripts/check-agent-context.mjs` | 入口上下文文档预算检查（AGENTS/规则入口） | 改入口文档时同步复核预算与引用 |
| `check:env-flags` | `scripts/check-env-flags.mjs` | 构建期开关门禁：禁止用 `NEXT_PUBLIC_*` 控制产品功能 | 需要开关时走后端设置/能力清单 |
| `check:env-contract` | `scripts/check-env-contract.mjs` | 运行时 `WBFM_*` 环境变量契约门禁（登记、直读冻结、文档同步、ENV_FLAGS 一致性） | 契约在 `scripts/.env-contract.json`；新代码走 `@wbfm/config` 的 `readEnv()`/`getEnvFlag()`/`isEnvFlagOn()`（含 `readDataRootEnv()`/`readMcpToken()`）；历史直读仅剩 `packages/sandbox/src/host-entry.mjs`（独立 `.mjs` 入口，已评审例外 reviewBy 7.80，只减不增），新增变量须同时补 `docs/development.md` 环境变量表 |
| `check:assets` | `scripts/assets/check-assets.mjs` + `scripts/assets/check-licenses.mjs` | 资产文件与许可证清单校验 | 新增模型/音频/图片时同步资产登记与许可证据 |
| `check:surfaces` | `scripts/check-surfaces.mjs --check` | 表面层级门禁（Surface System / S1） | 基线在 `scripts/.surfaces-baseline.json`，只减不增 |
| `check:e2e-isolation` | `scripts/check-e2e-isolation.mjs` | E2E 隔离门禁：每个 spec 必须在 `beforeAll` 调 `resetE2eData` | 新写 E2E 用例先接入隔离辅助 |
| `check:bug-regression` | `scripts/check-bug-regression.mjs` | Bug 记录表的回归用例引用校验 | 修复 Bug 时补齐回归用例与记录引用 |
| `audit:patterns` | `scripts/check-patterns.mjs` | 缺陷预防手册（P1–P8）可静态识别危险模式扫描 | 陈旧计数/基线在 `scripts/.patterns-baseline.json` |

## 2. 其他校验与报告脚本（不在 `pnpm check` 主链）

| `pnpm` 命令 / 入口 | 脚本 | 职责 | 接线/注意 |
|---|---|---|---|
| `check:exports` | `scripts/check-package-exports.mjs` | 构建后包导出冒烟（按 `package.json#exports` 解析 dist） | 需先构建 `core/shared`；CI 在 `build:web` 后执行 |
| `check:perf` | `scripts/perf/perf-budget.mjs` | 性能预算检查 | `perf:baseline` 写基线；改动性能敏感路径后跑 |
| `check:family` | `scripts/avatar/validate-family.mjs` | 角色家族资产/契约校验 | 动 VRM/道具族谱后执行 |
| `check:arms` / `check:scenes` | `apps/web` vitest（`scripts` 无入口） | 手臂审计 / 场景用例子集 | 归 `package.json`，不直接调用脚本 |
| `report:dead-exports` | `scripts/report-dead-exports.mjs` | 只读疑似死代码导出报告（`zero-ref` / `self-only` / `test-only`） | **不自动删代码**；默认跳过 `docs/plan/<版本>/dead-exports-*.md`、`--out` 目标与 `--exclude` 路径，避免报告自引用 |
| `bughunt:inventory` | `scripts/bug-hunt/inventory.mjs`（测试 `inventory.test.mjs`） | 生成 Bug Hunt 只读审计工作单：最近提交/变更文件映射 7 视角、bug-registry 统计 | 只读不改仓库；流程见 [docs/runbooks/bug-hunt.md](../docs/runbooks/bug-hunt.md)；支持 `--since <ref>` / `--json` |
| `verify:fast` | `scripts/verify-fast.mjs` | L1 快速验证映射器 | 不替代全量验证，不改 CI 必跑集合 |
| `selftest` / `selftest:list` | `scripts/selftest.mjs`（`scripts/selftest/*`） | 注册表驱动的跨层场景自测子系统 | 场景注册在 `scripts/selftest/registry.mjs` |
| `test:impact` | `scripts/test-impact.mjs` | 变更影响面分析（质量工程专项 E） | 只读分析，输出建议测试范围 |
| — | `scripts/cdp-window-identity.mjs` | CDP 验收选窗硬门禁：仅接受主进程 `app:get-window-role` 回答 | 不按 URL/标题/尺寸猜窗口；不提供导航/关闭能力 |
| — | `scripts/mutation-summary.mjs` | Stryker JSON 报告汇总为 Job Summary | 配合 `mutate:reliability` 使用 |
| `check:mutation-ratchet` | `scripts/check-mutation-ratchet.mjs`（测试 `check-mutation-ratchet.test.mjs`） | 变异得分 ratchet：读取 Stryker JSON 报告对照 `scripts/.mutation-baseline.json`（当前 68.7%），低于基线/报告缺失/无有效变异体失败 | nightly `mutation-nightly` 在 Stryker 后执行；基线只增不减，调整须评审；口径与 `mutation-summary.mjs` 一致 |
| `review:reminders` | `scripts/review-reminders.mjs`（测试 `review-reminders.test.mjs`） | 基线 `reviewBy` 续期自动提醒（ENG-05）：扫描带 reviewBy 的基线 JSON，按当前版本分为已到期/临近到期（默认 ≤3 个 minor）/排期/无法解析，输出 Markdown（`--json` 结构化） | 只读、不阻断；CI `quality-and-tests` 在 `pnpm check` 后写入 Job Summary；阻断仍由各 `check:*` 的 reviewBy 到期校验负责 |
| — | `scripts/manual-update-guard.mjs`（测试 `manual-update-guard.test.mjs`） | `--update` 人工确认保护（ENG-05）：交互终端需输入 `y` 确认；非交互环境必须人工复核后显式 `--confirm`，否则退出 1 且不改基线；测试守护 6 个 `--update` 脚本全部接入 | 所有可改写基线脚本（core-domains / doc-links / env-contract / feature-deps / msw / route-db）的 `--update` 分支开头调用；CI 禁止 `--update`（`check-gates.test.mjs` 守护） |
| `test:e2e:report` | `scripts/e2e/report-quality.mjs`（测试 `report-quality.test.mjs`） | E2E 质量摘要（Playwright JSON）：flaky 率、失败 Top、额外重试次数；写 GitHub Job Summary 与 `apps/web/test-results/e2e-quality.json` | CI/nightly 在 E2E 后 `if: always()` 执行；`--scope smoke\|full` 区分 CI 冒烟与 nightly 全量基线（JSON 带 `scope`）；无报告/坏 JSON 时安全跳过（exit 0）；失败清单仍由 `summarize-failures.mjs` 负责 |
| `test:e2e:trend` | `scripts/e2e/flaky-trend.mjs`（测试 `flaky-trend.test.mjs`） | E2E flaky 趋势入库（ENG-04）：本次 `e2e-quality.json` + 最近 N 次 nightly `web-e2e-nightly` artifact（`gh run download`）汇总为趋势表/汇总结论；`--current/--runs/--repo/--workflow/--json-out/--no-gh` | 只读、非阻断、恒 exit 0；历史 artifact 缺失或读取失败只记说明；nightly `web-e2e-nightly` 在质量摘要后写入 Job Summary；`actions: read` 权限仅用于读取 artifact |
| `test:e2e:smoke` | `apps/web` playwright CLI 过滤 11 个关键 spec（`critical-path`、`00-onboarding`、`a11y-core`、`appearance-v18`、`command-palette-v24`、`web-network-v411`、`voice-vad`、`i18n-language`、`responsive-v23`、`v420-cold-start`、`v420-first-token-budget`） | Web E2E 冒烟子集（47 例，CI 每次推送/PR 执行，≤15 分钟） | 全量 `pnpm test:e2e`（64 spec / 212 例）由 nightly `web-e2e-nightly` 执行；ENG-04 分层，见 `docs/development.md`「E2E 质量信号」 |
| — | `scripts/theme-contrast.mjs` | 主题色板 WCAG 对比度校验（无依赖） | 改主题色板时执行 |
| — | `scripts/playwright-guard.mjs` | Playwright 浏览器中止时强制关闭的加载守卫 | 直接启动 Playwright 的脚本顶部引入 |

## 3. 测试接线

- **`pnpm test:scripts`**：用 `node --test` 跑 `scripts/` 下的单测，当前清单（与 `package.json` 逐条同步）：
  - avatar：`scripts/avatar/locomotion-metrics.test.mjs`、`locomotion/support-phase.test.mjs`、`locomotion/gait-phase.test.mjs`、`locomotion/v78-sample.test.mjs`、`locomotion/v78-task3.test.mjs`、`locomotion/v78-task7.test.mjs`、`idle-presence-sample.test.mjs`、`spatial-attention-sample.test.mjs`、`vrma-ledger.test.mjs`；
  - motion：`scripts/motion/__tests__/` 下 `bvh-to-vrma`、`procedural-to-vrma`、`inspect-vrma`、`pilot-playback`、`joint-limits-catalog`、`joint-limits-loader`、`pose-metrics`、`analyze-vrma-joints`、`joint-analysis-golden`、`semantic-analysis`、`production-actions`、`motion-recipes`、`workbench` 共 13 个测试文件；
  - 治理/脚本：`scripts/cdp-window-identity.test.mjs`、`scripts/knowledge/knowledge-index.test.mjs`、`scripts/repo-health-check.test.mjs`、`scripts/check-agent-context.test.mjs`、`scripts/verify-fast.test.mjs`、`scripts/check-doc-links.test.mjs`、`scripts/check-gates.test.mjs`、`scripts/report-dead-exports.test.mjs`、`scripts/bug-hunt/inventory.test.mjs`、`scripts/public-mirror.test.mjs`（公开副本判定：`scripts/public-mirror.mjs`，供 docs 类门禁在 GitHub 公开副本上降级）。
- **`pnpm test:eval`**：`scripts/eval/lib/replay-report.test.mjs`、`replay-history.test.mjs`、`memory-task-report.test.mjs`、`report-files.test.mjs`。
- **`pnpm test:perf`**：`scripts/perf/lib/chat-perf-report.test.mjs`。
- 新增/重命名测试文件时，同步修改 `package.json` 对应 `test:scripts` / `test:eval` / `test:perf` 清单。

## 4. 验收与评测脚本

| `pnpm` 命令 | 脚本 | 职责 |
|---|---|---|
| `eval:acceptance` / `eval:acceptance:report` | `scripts/acceptance/run.mjs`（`cases.mjs`、`trace-to-scenario.mjs`） | 自动验收：Fake Web + 真实 Next + 场景剧本 + 报告 |
| `eval:memory` | `scripts/eval/eval-memory.mjs` | 记忆评测 |
| `eval:self` | `scripts/eval/eval-self.mjs` | Self 自我模块评测 |
| `eval:search` | `scripts/eval/eval-operator-search.mjs` | 操作搜索评测（需先构建 database/core） |
| `eval:memory:task` | `scripts/eval/eval-memory-task.mjs` | 任务记忆评测 |
| `memory:eval` | `scripts/eval/memory-report.mjs` | 记忆报告（需先构建 core） |
| `eval:companion` | `scripts/eval/companion-report.mjs` | 陪伴评测报告（需先构建 shared） |
| `eval:agent` | `scripts/eval/eval-agent.mjs` | Agent 评测 |
| `eval:agent:server` | `scripts/eval/with-server.mjs --script=scripts/eval/eval-agent.mjs` | 带本地服务的 Agent 评测 |
| `eval:context` | `scripts/eval/eval-context.mjs` | 上下文评测 |
| `eval:replay` | `scripts/eval/with-server.mjs --script=scripts/eval/eval-replay.mjs` | 回放评测 |
| `eval:tools` | `scripts/eval/tool-eval.mjs` | 工具调用评测 |
| — | `scripts/eval/agent-smoke.mjs`、`eval-knowledge.mjs`、`eval-proactive.mjs`、`eval-tool-compact.mjs` | 增补评测入口（独立运行） |

`scripts/eval/fixtures/`、`*-golden.json` 为评测夹具与 golden 数据；`scripts/eval/lib/` 为评测公共库（HTTP/SSE/断言/报告/夹具），修改后跑 `pnpm test:eval`。

## 5. 构建、发布与同步工具

| `pnpm` 命令 / 入口 | 脚本 | 职责 | 维护注意 |
|---|---|---|---|
| `dev:web` / `dev:desktop` 辅助 | `scripts/dev-web.ps1`、`scripts/dev-desktop.ps1` | 本地一键开发（环境检查 + 启动） | 仅 Windows PowerShell 脚本 |
| `props:build` | `scripts/avatar/generate-props.mjs` | 生成道具资产定义 | 修改道具表后重新生成并跑资产门禁 |
| `archive:win` / `release:win` | `scripts/archive-installer.ps1` | 归档 Windows 安装三件套（exe/blockmap/latest.yml） | 与 `dist:win` 产物结构保持一致 |
| `release:manifest` / `release:verify` | `scripts/release-manifest.mjs` | 发布产物清单（SHA256SUMS.txt + build-info.json）生成与复核 | `release.yml` 打包后生成并 `--check`，随 artifact 与草稿 Release 上传；发版前/归档后执行 `--check` |
| `release:sbom` | `scripts/release-sbom.mjs` | 发布 SBOM（CycloneDX 1.5 `sbom.cdx.json`）：从 `pnpm list --prod --json` 生产依赖树提取组件（name@version 去重排序），确定性 serialNumber，支持 `--check` | 在 `release-manifest` 之前运行（使其纳入校验清单）；`--self-test` 覆盖收集/purl/serial/差异；测试见 `scripts/release-artifacts.test.mjs` |
| `release:reconcile` | `scripts/release-reconcile.mjs`（测试 `release-reconcile.test.mjs`） | 发布状态对账（ENG-06，只读）：读取 `gh release list/view --json` 或 GitHub API 导出的 releases JSON，核对目标 tag 存在且唯一、`--expect draft|published`、必需资产（`--assets core` 安装三件套 / `full` 追加 SHA256SUMS+build-info+SBOM）、历史 untagged/乱序发布与本地产物版本；输出 errors/warnings 与 `--json-out`，`--strict` 升级警告，`--ignore-history` 跳过历史检查 | 发版后执行（见 development 发版流程第 7 步）；v7.70.0 历史发布早于 SBOM/清单接线，基线复核用 `--version 7.70.0 --assets core`；`--self-test` 覆盖干净/状态不符/缺资产/untagged/发布顺序/strict/ignoreHistory/资产集 |
| `voice:manifest:check` / `voice:manifest:sync` | `scripts/voice/sync-kokoro-manifest.mjs` | Kokoro 语音模型清单校验/同步 | 模型包变更后同步清单与许可证 |
| `sync-version` / `sync-version:check` | `scripts/sync-version.mjs` | 版本号单一事实源同步 | 发版前先 `--check` |
| `perf:chat-report` / `perf:chat-samples` | `scripts/perf/chat-report.mjs`、`scripts/perf/chat-samples.mjs` | 聊天性能报告与采样 | 与 `scripts/perf/lib/chat-perf-report.mjs` 配套；改动后跑 `pnpm test:perf` |
| `perf:pet-longrun` | `scripts/perf/pet-longrun.mjs` | 桌宠长跑性能压测 | 结合 `check:perf` 预算使用 |
| `motion:workbench` | `scripts/motion/workbench/server.mjs` | 动效工装本地服务（`index.html` + `lib.mjs`） | 改工装后跑 `scripts/motion/__tests__/workbench.test.mjs` |
| — | `scripts/sign-capability.mjs` | 能力包清单签名（作者侧，不参与运行时） | 私钥/签名材料不入库 |
| — | `scripts/publish-github.ps1` | 将 `main` 逐提交重放到无资料 GitHub 公开副本 | 只此通道更新 `github`，禁止直接推 `main` |
| — | `scripts/wbfm-db.mjs` | 本地数据库查看工具（零额外依赖） | 只读排障用 |

## 6. 目录索引

| 目录 | 内容与入口 | 说明 |
|---|---|---|
| `scripts/acceptance/` | `run.mjs`、`cases.mjs`、`trace-to-scenario.mjs` | v4.11 自动验收链路 |
| `scripts/assets/` | `check-assets.mjs`、`check-licenses.mjs`、`build-gallery.mjs`、`lib/*`、`asset-budget.json`、`morph-snapshots.json` | 资产/许可门禁与画廊构建 |
| `scripts/avatar/` | `validate-family.mjs`、`generate-props.mjs`、`vrma-ledger.mjs`、`locomotion-metrics.mjs`、`idle-presence-sample.mjs`、`spatial-attention-sample.mjs`、`compress-vrm.mjs`、`normalize-vrm-meta.mjs`、`v78-gait-workbench.mjs`、`v78-task3-*`、`v78-task7-*`、`v79-*`、`v710-*` 等 | VRM 资产、步态/注意力采样、v78/v79/v710 验收矩阵与工装；`locomotion/` 与 `lib/` 为支撑库 |
| `scripts/eval/` | 见 §4；`lib/`、`fixtures/`、`*-golden.json` | 评测入口与夹具 |
| `scripts/knowledge/` | `knowledge-index.mjs`、`lib/index-store.mjs`、`infer.mjs`、`lifecycle.mjs`、`map.mjs`、`taxonomy.mjs`、`validate.mjs` | 知识索引 CLI 与校验库；`check:knowledge` 接线 |
| `scripts/motion/` | `bvh-to-vrma.mjs`、`procedural-to-vrma.mjs`、`inspect-vrma.mjs`、`analyze-vrma-joints.mjs`、`joint-limits-lib.mjs`、`recipes-lib.mjs`、`analysis/*`、`workbench/server.mjs`、`__tests__/*` | 动效转换/检查/分析/工装；数据在 `pilots/`、`recipes/`、`sources/`、`joint-limits.json` |
| `scripts/perf/` | `perf-budget.mjs`、`chat-report.mjs`、`chat-samples.mjs`、`pet-longrun.mjs`、`pet-directive-soak.mjs`、`web-navigation*.mjs`、`compare-web-navigation.mjs`、`seed-web-navigation.mjs`、`lib/chat-perf-report.mjs` | 性能预算、聊天/桌宠长跑与 Web 导航对比 |
| `scripts/selftest/` | `cli.mjs`、`registry.mjs`、`runner.mjs`、`report.mjs` | `selftest.mjs` 内部实现 |
| `scripts/verify/` | `v5.7-acceptance.mjs` | v5.7 历史验收脚本 |
| `scripts/e2e/` | `summarize-failures.mjs`、`report-quality.mjs` | E2E 失败摘要 / 质量摘要（flaky 率、失败 Top、重试次数）辅助 |
| `scripts/fixtures/web/` | `server.mjs` | 自动验收用 Fake Web |
| `scripts/voice/` | `sync-kokoro-manifest.mjs` | Kokoro 清单同步（见 §5） |

## 7. 基线与策略文件

| 文件 | 消费者 | 用途 |
|---|---|---|
| `scripts/.coverage-baseline.json` | `check-coverage-ratchet.mjs` | 覆盖率阈值基线（只升不降；9 包；web 已含全局 statements/lines/branches/functions 阈值） |
| `scripts/.cycles-baseline.json` | `check-cycles.mjs` | 已登记循环依赖基线 |
| `scripts/.doc-links-baseline.json` | `check-doc-links.mjs` | 存量坏链基线（只减不增） |
| `scripts/.lines-whitelist.json` | `check-file-lines.mjs` | 行数白名单（带到期版本） |
| `scripts/.msw-baseline.json` | `check-msw.mjs` | MSW 收敛路径基线 |
| `scripts/.patterns-baseline.json` | `check-patterns.mjs` | 危险模式存量计数基线 |
| `scripts/.repo-health-policy.json` | `repo-health-check.mjs` | 仓库健康预算策略 |
| `scripts/.structure-baseline.json` | `check-structure.mjs` | 目录存量与例外登记 |
| `scripts/.surfaces-baseline.json` | `check-surfaces.mjs` | 表面层级存量基线 |

> 基线只能按治理流程下调；禁止为了通过门禁在功能改动中顺手放宽。需要刷新时单独提交并说明原因。

## 8. 维护清单（新增/改名脚本时）

1. 脚本放入对应分类目录，文件头写清用途、用法与退出码；门禁脚本尽量提供 `--self-test`。
2. 同步 `package.json`：新增 `pnpm` 命令；若属于 `pnpm check` 链，按依赖顺序加入 `check`；测试文件加入 `test:scripts` / `test:eval` / `test:perf`。
3. 同步本文件：更新对应分类表、接线列与目录索引；删除脚本时一并移除条目。
4. 如新增/修改基线文件，更新 §7 并在变更说明中写清原因与到期版本。
5. 验证：
   ```powershell
   node scripts/check-doc-links.mjs
   node --test scripts/check-gates.test.mjs scripts/report-dead-exports.test.mjs
   pnpm test:scripts
   ```
   涉及知识点/门禁接线变化时再跑 `pnpm check`。
