# 开发与测试指南

## 环境准备

1. 安装 Node.js ≥ 22.13（推荐 24，见 `.nvmrc`）与 pnpm 11.24（corepack：`corepack enable`）。
2. 仓库根执行 `pnpm install`。Windows 下 pnpm 构建白名单已在 `pnpm-workspace.yaml`（`allowBuilds`）配置。
3. 推荐 VS Code 插件：ESLint、Prettier、Tailwind CSS IntelliSense。

## 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm dev:web` | Next dev（127.0.0.1:42337） |
| `pnpm dev:desktop` | Electron 开发态（自动等待 Next dev 就绪） |
| `pnpm build` | Turborepo 全量构建（web 产出 `.next/standalone`） |
| `pnpm typecheck` / `pnpm lint` | 类型检查 / Lint（含分层边界规则） |
| `pnpm lint:boundaries` | 仅扫描分层边界违例（`import/no-restricted-paths`） |
| `pnpm check` | lint + typecheck + check:lines 聚合门禁 |
| `pnpm check:lines` | 300 行硬门禁 + 260 行预警（`--self-test` 自测） |
| `pnpm check:scenes` | 剧本跨场景 lint + cue 时间线 golden 快照 |
| `pnpm check:structure` | 目录直接文件预算、多文件入口与公开面检查 |
| `pnpm check:cycles` | 循环依赖检查（存量基线冻结） |
| `pnpm check:msw` | 测试网络 mock 门禁：阻止新增 `vi.stubGlobal('fetch')`，存量基线渐进收敛 |
| `pnpm check:ascii` | Markdown 框图宽度检查（中文对齐） |
| `pnpm sync-version` / `pnpm sync-version:check` | 同步 / 校验 root 版本到各包与 `version.ts` |
| `pnpm test:unit` | 全仓单元测试（覆盖率阈值阻断） |
| `pnpm test:integration` | Web API 集成测试全集（内存库 + 路由直调） |
| `pnpm test:e2e` | Web 关键路径 E2E（Playwright + Mock 供应商） |
| `pnpm test:e2e:desktop` | Electron 冒烟（构建 → 归集 → pack:dir → 启动断言） |
| `pnpm eval:acceptance` | 离线全链路自动验收（Fake Web + 场景化 mock） |
| `pnpm eval:tools` | 工具链路评测（promptfoo；mock 自动起服务，real 需指定 base-url/assistant-id） |
| `pnpm eval:agent:server` | 多智能体协作回归（自动起 mock 服务） |
| `pnpm eval:memory:task` | 任务级记忆评测（mock 离线剧本：犯错 → 写规则 → 冷启动复用；低于基线退出码 1）；`--report=PREFIX` 双写 `PREFIX.json`/`PREFIX.md`，`--real` 出真实模型对照报告（不进 CI） |

> 端口约定：Web dev **42337**、Electron CDP **42338**；可分别用 `WBFM_DEV_PORT` / `WBFM_DEBUG_PORT` 覆盖。
> dev 默认走 **Turbopack**（`pnpm dev:web` / `pnpm dev:desktop`）：webpack dev 下切页会反复重编译（本项目路由与共享包多，实测单页 10s+），生产构建仍走 webpack；`pnpm dev:desktop` 遇 Turbopack 兼容问题可 `WBFM_DEV_BUNDLER=webpack` 回退。
> 测试类固定端口一律取 **32xxx**（E2E 32339、验收 32341、工具评测 32342、eval 包装器 32340、夹具 32101–32104），刻意低于 Linux 临时端口段（32768–60999）：该段内的固定端口会被出站连接随机占用，导致 CI 上 `bind EADDRINUSE`（B-54）。新增测试端口须遵守同一约定。
> 剧本引擎（Director / 行为场戏 / `__petDebug`）需要构建期开关：`$env:WBFM_PET_SCRIPT='1'; pnpm dev:desktop`。
> 舞台深链：`/stage?run=`（协作）、`/stage?meeting=`（会议）、`/stage?stage=play&ep=late-tea-break`（小剧场，M4）。
> 小剧场硬化（M4）：语音按角色声线逐句合成，BGM 复用 4 首 CC0 曲目、说话时 duck 35%，开场/换句有合成短音效，右上角可静音；工具栏支持暂停/继续、上一句/下一句、重播；三席加载完成前有进度幕布；分享卡 PNG 仅桌面端可保存。内置 4 集（`late-tea-break` / `morning-drill` / `proposal-night` / `rainy-wait`），每集分幕并可切换背景/配乐/类型标签；英文界面走 `titleEn` / `textEn`；舞台角色按相对位置自动向内微转。剧场单测：`pnpm --filter @wbfm/web exec vitest run src/features/stage/theater/__tests__`。
> 背景音乐：`features/music` 提供全局播放器；主题曲 3 首组内轮播，氛围音乐 8 首；设置页 `#panel-music-library` 可导入歌曲并复制氛围清单；播放偏好存 localStorage，导入音频存 IndexedDB；进入舞台路由随主布局卸载。内置 11 首均为 OpenGameArt 的 CC0 1.0 曲目，可随仓库与安装包分发；来源与作者见 `ASSETS-LICENSE.md`。MP3 验收用系统 Edge/Chrome（Playwright 内置 Chromium 不含 MP3 解码）。单测：`pnpm --filter @wbfm/web exec vitest run src/features/music`。

Windows 下另有带环境自检的一键脚本：`./scripts/dev-web.ps1`、`./scripts/dev-desktop.ps1`（检查 node/pnpm 版本与依赖安装后启动）。

## 环境变量参考

| 变量 | 作用 |
|---|---|
| `WBFM_DATA_ROOT` | 覆盖数据根目录（默认 `~/.workbuddy-for-me`） |
| `WBFM_MOCK_AI` | 置 `1` 时注入进程内 Mock 供应商（`mock-chat` / `mock-embed`，伪语义检索），无需真实模型服务 |
| `WBFM_MOCK_SCENARIO` | 场景化 mock 剧本 JSON 路径（仅 `WBFM_MOCK_AI=1` 生效；消息含 `[scenario:名称]` 时按轮下发工具调用） |
| `WBFM_FETCH_ALLOW_PRIVATE` | 置 `1` 放行回环/私网抓取（仅 Fake Web 验收进程使用；生产禁止设置） |
| `WBFM_FIXTURE_PORT` / `WBFM_ACCEPTANCE_PORT` / `WBFM_EVAL_PORT` | Fake Web、自动验收、eval 包装器的端口覆盖 |
| `WBFM_E2E_FIXTURE_PORT` | Playwright E2E 的 Fake Web 端口（默认 32102，配置与规格共用） |
| `WBFM_SERVER_MANAGED` | `1` 启用托管模式令牌守卫（Electron 主进程注入） |
| `WBFM_TOKEN` | 托管模式访问令牌（启动时随机生成） |
| `WBFM_SERVER_PATH` | 覆盖 standalone server.js 路径（Electron 冒烟降级场景使用） |
| `WBFM_USER_DATA_DIR` | 覆盖 Electron userData（单实例锁/窗口状态落此；测试隔离用） |
| `WBFM_DEV` | 置 `1` 强制开发态行为（加载 dev server、打开 DevTools） |
| `WBFM_PET_SCRIPT` | 置 `1` 在构建期注入剧本引擎与 `__petDebug` 调试面板（默认不含） |

## 编码约定

- **单文件 ≤ 300 行**：超出拆为子组件 / 纯函数；配置或生成文件走 `scripts/.lines-whitelist.json` 并写明理由。260–299 行为预警档（`pnpm check:lines` 列出但不阻断），热点在撞红线前即可见。
- 分层：页面只做装配；业务逻辑在 `packages/core`；数据访问走 repository；出站 HTTP 走 `packages/ai`。
- 路径：数据目录只能来自 `@wbfm/config` 的 `getDataRoot()`，禁止他处硬编码（仓库不变量测试强制）。
- 错误码：唯一事实源 `packages/shared/src/errors/error-codes.ts`；路由层经 `toErrorResponse` 归一（业务错误 / ProviderError / Zod 422 / 兜底 500）。
- 数据迁移：「读兼容、写收敛」——读取允许旧字段别名兜底，新写入只落规范字段。
- 外部请求：统一 ai 包 HTTP 底座（超时/退避/认证注入/错误归一化，5xx 重试耗尽→PROVIDER_ERROR，超时→PROVIDER_TIMEOUT，SSE 不重试），禁止前端直连供应商。
- 文档图表：**统一用 Mermaid**（架构/拓扑/流程/状态机/时序/依赖/里程碑/UI 草图），不再新增 ASCII 框图；含中文的代码块禁止闭合框，纯文本清单也只允许「右侧开放框」（无右边框、标题独立成行）。Mermaid 块首行加统一 init 指令（`fontSize 14px`、`wrappingWidth 600`、`htmlLabels false`）。提交前跑 `node scripts/check-ascii-width.mjs`，完整规范见 `.trae/skills/ascii-diagram-alignment/SKILL.md`。
- 构建期开关：产品功能禁止用 `NEXT_PUBLIC_*` 控制——正式构建不注入环境变量时会静默失效，而设置页入口仍然可见；只有调试/构建元信息可进白名单（理由写在 `scripts/check-env-flags.mjs`）。每日任务的心跳放服务端（如 `generation/schedule/server-tick.ts`），不要依赖某个窗口挂载。

## 对话意图与主智能体策略

- **识别**：v4.8 规则意图（零模型成本）+ 可选小模型分类器；输出 `TurnIntent { kind, confidence, signals, suggestedTaskMode, source }`，7 类：`chitchat / knowledge / follow_up / tool_task / clarify / memory_write / reminder`。低置信度或分类器超时一律回落 `fallback`，不影响主链路。
- **既有用途**：按意图分配上下文块配额（`ContextPlan`）、高置信寒暄/澄清走轻量回合（不注入技能提示词与流程工具声明）、显式记忆命令先于召回执行、预判压缩；标签落 `turn_intent` 事件，上下文面板可见。
- **v4.11 延伸到主智能体**：高置信度（`≥0.7` 且非 `fallback`）时，在 system 的「全局追加」之后注入一行 `【本轮倾向】`，提示任务执行/知识问答/追问/澄清的行为重点。它**只加引导，不删工具、不降检索**；寒暄、记忆写入、提醒不注入，避免过度约束自然对话。
- **可观测**（v4.12）：`turn_intent` 事件记录 `hintApplied` 与 `suggestedTaskMode`；上下文面板显示「主智能体提示：已注入/未注入」与「建议任务模式（不自动切换）」，每轮结束自动刷新。
- **发送前建议**（v4.12）：规则意图纯函数在 `@wbfm/shared/schemas`，输入区按草稿实时判断 `tool_task`，显示一键切换提示；不自动切模式。
- **调试**：对话内查 `turn_intent` 事件或上下文面板「最近意图」；误判排查优先看 `signals` 与 `confidence`，不要通过加工具/加检索掩盖意图问题。

## 包发布形态（exports 条件）

每个包的 `.` 与各域子路径使用同一组条件：

- `types` / `development` → `src/...` TS 源（编辑器、Next dev、Vitest 直接消费源码）。
- 生产 import/require → `dist/index.mjs|cjs`（tsup 单 bundle，turbo `^build` 保证顺序）。
  子路径在生产条件下同样解析到根 bundle——v1.1 的域拆分是**源码架构边界**，不做产物级 chunk 拆分（避免跨 chunk 类身份多副本）。

### 域子路径（v1.1 M2 起）

跨包导入优先用域子路径，根 barrel（`@wbfm/<pkg>`）仅在 v1.1 兼容期保留；本仓内部消费已全部迁到子路径，新代码不要再写根 barrel 导入。

- `@wbfm/core`：`/agent` `/secrets` `/services` `/chat` `/memory` `/ingestion` `/retrieval` `/tools` `/computer` `/mcp` `/serving` `/skills` `/backup` `/share` `/flow` `/voice`
- `/voice`（v1.1 M3 起）：语音运行时编排（VoiceRuntime 引擎缓存键/sid 三级解析/settings 失效重建、模型下载与齐备性、语音设置读写）。它依赖 `@wbfm/voice`（sherpa-onnx-node 原生绑定），**有意不聚合进 core 根 barrel**，避免无关消费者被拉入原生模块图；生产条件指向独立打包入口 `dist/voice.*`（tsup 多入口，叶子域无跨入口类共享）。web 侧只保留 singleton（globalThis HMR）、withVoice SSE 传输桥与同签名 re-export 薄壳。
- `@wbfm/shared`：`/schemas` `/types` `/errors` `/api` `/constants` 及叶契约 `/backup` `/updater` `/pet` `/command`
- 域 barrel 只导出本域公开面；需要新跨域能力时，在对应 `src/<域>/index.ts` 增补导出，不要深链其他包的 `src` 文件。
- 测试里的 `vi.mock()` 按**模块说明符**拦截：改子路径导入后，mock 目标也要改成同一个子路径（如 `vi.mock('@wbfm/shared/constants')`），否则替换不生效。

## 分层与 internal 约定

依赖方向由 ESLint `import/no-restricted-paths` 机械强制（根 `.eslintrc.cjs` 与 `apps/web/.eslintrc.json`；v1.1 M0 起 warn，M5 翻 error），不依赖口头记忆：

```text
apps/web      → packages/{shared, config, database, ai, core, voice} 的公开面
apps/desktop  → packages/{shared, config}（桌面壳不碰业务与 DB）
packages/voice    → shared, config
packages/ai       → shared, config
packages/database → shared, config
packages/core     → shared, config, database, ai, voice（唯一聚合全部的编排层）
packages/shared, config → 不依赖任何业务包
另外：packages 不得反向依赖 apps；两个 apps 互不引用。
```

- **internal 私有目录**：包内仅供本包使用的实现放在 `src/<域>/internal/`。跨包/跨应用 import 任何包的 `internal/**` 会被规则命中；同包内部互相引用放行；测试文件（`*.test.*` / `*.spec.*` / `__tests__` / `__mocks`）允许跨层装配，规则关闭。
- 跨包消费只走公开面：包名导入（`@wbfm/<pkg>`）或域子路径；不要写指向其他包 `src` 的相对路径，也不要在 package.json 里声明违反上表的依赖（两者都会让门禁/typecheck 变红）。
- 自检命令：`pnpm lint:boundaries`（仓库根整体扫描，只看边界规则）；各包 `pnpm lint` 与 CI 同样执行该规则。
- 问答示例：**web 能不能 import core/internal？** 不能——web 只允许消费 core 的公开面；需要的能力应在 core 域 barrel 导出。测试里临时装配可以，非测试代码不行。

## 测试策略

### 分层与边界

- **单元测试**（`pnpm test:unit`）：config/database/ai/core statements ≥70%（Vitest 阈值阻断）；mock 边界为 fetch（供应商）、时间、数据根；不允许真实出网。
- **集成测试**（`apps/web/src/app/api/integration.test.ts`）：`mkdtempSync` 临时数据根 + 内存 SQLite + `__buildContainerForTest` 注入容器，路由 handler 直调 `new Request(...)`；覆盖级联删除、SSE 上游失败落库、错误码矩阵一致性等跨层行为。
- **Web E2E**（`tests/e2e/critical-path.spec.ts`，`pnpm test:e2e`）：Playwright 启动 next dev（端口 32339，`WBFM_MOCK_AI=1` + 临时数据根，`reuseExistingServer: !CI`），5 个串行场景：供应商/模型配置 → 流式对话与中途停止 → 知识库上传索引 → RAG 带引用问答 → 四模块导航。
- **Web E2E · 联网路径**（`tests/e2e/web-network-v411.spec.ts`）：Playwright 同时启动 Fake Web（端口 32102）并把场景剧本注入服务进程；覆盖三页并发抓取、零人工确认、工具时间线 3 次成功、请求到达跨度 <150ms。
- **Electron 冒烟**（`apps/desktop/e2e/smoke.spec.ts`，`pnpm test:e2e:desktop`）：`run-e2e.mjs` 串行执行 web build → desktop build → prepare-server（归集 standalone）→ electron-builder --dir → Playwright `_electron.launch`；断言窗口渲染、四模块导航、webPreferences 安全基线（contextIsolation/sandbox/no nodeIntegration）、托管令牌 401/200。
- **契约快照**（`pnpm test:contracts`）：`packages/core/src/tools/contract/tool-contracts.test.ts` 序列化每个内置工具的 `permission / alwaysConfirm / required`，并守护 `DEFAULT_AGENT_POLICY` 与 `RESEARCH_DEPTH_PRESETS`；权限或预算常量变更必须显式更新快照。
- **跨层自测**（`pnpm selftest`）：注册表驱动的场景子系统，用真实内存库与沙箱验证补偿恢复、路径越界、沙箱降级、自我时间与纪念日额度等跨层行为；详见 [testing.md](./testing.md)，`pnpm selftest:list` 可查看全部场景。
- **离线自动验收**（`pnpm eval:acceptance`）：`scripts/acceptance/run.mjs` 起 Fake Web（`scripts/fixtures/web/server.mjs`）+ 真实 Next 服务（`WBFM_MOCK_AI=1` + `WBFM_MOCK_SCENARIO` + `WBFM_FETCH_ALLOW_PRIVATE=1`），按 `tests/scenarios/*.json` 剧本逐案跑真实对话链路；断言人工确认次数、工具并发、缓存命中、旧结果折叠、溢出重试，以及 8K / 128K / 1M 三档窗口的预算与硬保险丝。
- **任务级记忆评测**（`pnpm eval:memory:task`）：对 `WBFM_MOCK_AI=1` 服务跑 `scripts/eval/memory-task-golden.json` 的 2 个场景（部署顺序、接口改动，各 3 轮）；默认幂等准备 eval-mock 栈，先关记忆跑对照，再开记忆按「犯错 → 写规则 → 冷启动复用」跑基线。指标为任务成功率、规则复用率、重复错误率与 token，低于基线退出码 1；`--out` 写 JSON，`--reset` 重建 mock 数据根，`--real` 仅抽样不作为 CI 阻断。实现依赖 mock 的 `[eval-task]` 探针，无需真实模型与网络。
- **trace 回放**（v4.11 P2-1）：`node scripts/acceptance/trace-to-scenario.mjs --base-url=<url> --conversation-id=<id>` 把真实回合的工具轨迹还原为场景与可判定预期，再用 `node scripts/acceptance/run.mjs --replay=<file>` 回放；断言工具顺序、失败工具、探针条数与零确认。
- **包导出冒烟**（v4.13）：`pnpm check:exports` 在 build 后按 `exports.import` 加载真实产物，断言 `@wbfm/core/context` 等子路径的关键符号存在，防止根 barrel 漏聚合在 next start/standalone 中变成运行期 undefined。

### 场景化 mock 与 Fake Web（v4.11 P0）

- 剧本只编排「模型的决策」：`turns[].toolCalls / delayMs / error`，编排、权限、预算、抓取全部走真实代码。终稿里的 `{{toolState}}` 会展开为模型实际看到的工具消息清单（含是否被折叠），用于断言语境预算是否生效。
- Fake Web 提供 `/simple` `/large` `/slow` `/redirect` `/json` `/empty` `/404` 与 `/__stats`（请求计数与到达时间），并发断言优先看请求到达跨度，绝对时延只配慢响应 + 宽阈值。
- 既有 eval 脚本用 `scripts/eval/with-server.mjs` 自动起服务，CI 里通过 `pnpm eval:agent:server` 运行。

### Mock 供应商

测试与无真实模型环境统一使用 `packages/ai/src/mock-provider.ts`（`WBFM_MOCK_AI=1` 注入）：

- `mock-chat`：流式回显；system 含【参考资料】时基于检索片段作答；消息命中「长回答/详细说说」输出约 3.5 秒长文本，供「中途停止」场景操作；`[eval-task] … require=要点A|要点B miss=错误说法` 按 system 是否包含全部要点返回确定性正确/错误回答，供任务级记忆评测。
- `mock-embed`：64 维多热编码（FNV-1a hash + 中文 2-gram），L2 归一化，共享 token 文本相似——驱动真实 top-k 检索链路。

### 网络 mock（MSW，v4.11 P1-1）

- 新增测试统一用 `@wbfm/ai/testing/msw`：`setupMsw([http.get(...)])` 自动注册 listen/reset/close，`onUnhandledFrame: 'error'` 保证未声明的出网立即失败。
- handler 内直接记录请求体、头与调用次数；SSE 用 `new HttpResponse(stream)`，abort 可通过 handler 的 `request.signal` 验证。
- 存量 `vi.stubGlobal('fetch')` 冻结在 `scripts/.msw-baseline.json`；`pnpm check:msw` 阻止新增，迁移后用 `node scripts/check-msw.mjs --update` 下调基线。
- 已迁移样例：`fetch-with-retry.test.ts`（HTTP 重试）、`openai/chat-stream.test.ts`（SSE + abort）、`fetch-webpage-tool.test.ts`（抓取/重定向/缓存）。

### Windows Smart App Control 注意事项

SAC 开启时，electron-builder 重打包产生的未签名 exe（hash 每次变化）会被系统 Application Control 拦截。`run-e2e.mjs` 自动检测该状态并降级：复制官方签名 `electron.exe` 为 `WbfmElectronHost.exe`（字节不变，SAC 放行）加载打包产物 `app.asar`，`WBFM_SERVER_PATH` 指向打包内 standalone server——生产链路（fork server / cipher 桥 / 令牌守卫）验证等价。关闭 SAC 不可逆，如需验证真实 exe 请自行在系统安全中心操作。

## 提交与远端

- **日常开发**：每个提交推送到工蜂 `tencent`（`git push tencent main`）。`main` 的上游已设为 `tencent/main`，直接 `git push` 即走工蜂。
- **小版本/补丁收口**：只做打 tag、blog/发行说明，完成后推 `tencent`；**不构建或归档安装包，不推 `origin`、不触发 GitHub CI/Release**。
- **GitHub `origin`**：只在大版本发布时推送，走 Actions CI / Release 与安装包产出，并在大版本归档安装包；日常与小版本不推。
- 大版本发布前先确认工蜂与 GitHub 的 `main` 指向同一提交，再打 tag 并推送 `origin`。


## CI 工作流

`.github/workflows/ci.yml`（ubuntu-latest，Node 版本读 `.nvmrc`）：

1. `pnpm install --frozen-lockfile`
2. `pnpm check`（lint + typecheck + 300 行门禁）
3. `pnpm test:unit` → `pnpm test:integration`
4. `pnpm build:web` → `pnpm eval:acceptance` → `pnpm eval:agent:server`
5. `playwright install --with-deps chromium` → `pnpm test:e2e`
6. 失败时上传 `apps/web/test-results` 与 `playwright-report` 产物

Electron 冒烟需 Windows 环境（better-sqlite3 原生重编译 + electron-builder），质量 CI 未纳入，本机执行 `pnpm test:e2e:desktop`。

`.github/workflows/release.yml`（windows-latest）负责安装包发布：手动触发只产出 artifact；推送 `v*` 标签时构建 NSIS 并发布 **draft** Release（含 latest.yml/blockmap）。流水线会校验标签名与 root package.json 版本一致（`pnpm sync-version:check`），并在打包后运行 `apps/desktop/scripts/verify-artifacts.ps1` 校验版本资源与 asar 依赖（配置了签名证书时同时校验签名链）。asar 依赖校验由 `apps/desktop/scripts/verify-asar-dependencies.mjs` 递归展开传递依赖，并核对每个 `.node` 已落到 `app.asar.unpacked`。打包必须使用 `pnpm exec electron-builder`：`npx` 会把进程环境标成 npm，在 pnpm hoisted 布局下漏收根级 `node_modules` 依赖（v2.22.0 事故）；`apps/desktop/package.json` 已写入 `packageManager`，即使调用方式变化也能判定为 pnpm。发布前置还包含 `pnpm check`，自检或后续步骤失败会自动删除草稿 Release（保留 tag）。

### Windows 本机构建的 winCodeSign 前置

electron-builder 的 rcedit（写入 exe 图标/版本资源）依赖 `winCodeSign-2.6.0` 工具包。electron-builder 26 使用带 `.state` 的新缓存布局，旧版手工解压出的 `winCodeSign-2.6.0` 目录不会被识别，仍会回源 GitHub；弱网下表现为 `Timeout awaiting 'request' for 600000ms`。正确做法是把官方 7z 预置到归档缓存，让 electron-builder 本地校验并解压：

```powershell
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
$dir = "$env:LOCALAPPDATA\electron-builder\Cache\winCodeSign-2.6.0"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$out = Join-Path $dir 'winCodeSign-2.6.0.7z'
Invoke-WebRequest -UseBasicParsing -Uri 'https://npmmirror.com/mirrors/electron-builder-binaries/winCodeSign-2.6.0/winCodeSign-2.6.0.7z' -OutFile $out
(Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
# 期望：cdaec7154dda7cc31f88d886e2489379a0625a737d610b5ae7f62a12f16743a4
```

首次解压时 7za 仍会因包内两个 macOS dylib 符号链接报错，electron-builder 允许「有产物即继续」；之后 `dist:win`/`pack:dir` 不再回源。一劳永逸方案是开启 Windows「开发者模式」（赋予非提权符号链接权限）。

## 发版流程

### 分支纪律（强制）

每个版本（含修复版本）都必须从**已合入上一版本的最新 main** 切出，禁止在上一个尚未合入的功能分支上继续叠加新版本：

1. 开发分支完成后先合入 main（`git merge --no-ff <branch>`），确认 main 已包含该分支再打 `vX.Y.Z` 标签。
2. 新版本分支只能在合入完成之后从 main 拉出；未合入的分支不得作为下一个版本的工作基线。
3. 合入前执行 `git branch -a --no-merged main`，结果必须为空；若有输出，逐条确认是待合入功能还是可删除的废弃分支。
4. 分支合入并发布后删除，避免长期分叉。

> 教训：v2.25 的「舞台拖动失速 + 引用折叠」修复只存在于 `fix/v2.25-citations-and-search-tuning`，后续 v2.26–v2.34 全部从 main 切出，导致修复连续 9 个版本未生效，v2.35 才补回。

发版前：

1. `pnpm verify:local`（等价于 `pnpm check` + `pnpm test:unit` + `pnpm test:integration` + `pnpm build:web`）。
2. `pnpm test:e2e`；Windows 机器执行 `pnpm test:e2e:desktop`。改到语音、检索、空态等交互时，至少先跑对应 spec（如 `pnpm --filter @wbfm/web exec playwright test tests/e2e/voice-vad.spec.ts`）；本机无法跑浏览器时需在提交说明里注明「E2E 交给 CI」，不能默认静态门禁已覆盖。
3. 数据兼容检查：`data/` 下 SQLite 迁移幂等；发布前用旧版本数据目录启动验证「读兼容」。
4. 升版只改 root package.json 的 version，执行 `pnpm sync-version`（同步 apps/web、apps/desktop 的 package.json 与 `packages/shared/src/version.ts`），提交。

发版：

5. 合入 main 后打附注标签 `vX.Y.Z` 并推送 → release.yml 在 Windows runner 上产出 NSIS 并创建 **draft** Release。
6. 在 GitHub 编辑 draft Release：核对资产（exe/blockmap/latest.yml 三件套）、粘贴并补全发行说明（v1.2 英文草稿：[v1.2-release-notes-en.md](./roadmap/archive/v1/v1.2-release-notes-en.md)，发布前填日期与 sha256），人工转正式发布。
7. 真机验证：旧版安装包应用内「检查更新」走完整更新链；全新安装走首次启动向导（详见各版本真机验收清单）。

本机构建（调试安装器）用 `pnpm --filter @wbfm/desktop dist:win`（自动 build web → 归集 → electron-builder，`--publish never`），产物在 `apps/desktop/release/`。

### 代码签名（当前未购买证书）

无证书时构建自动跳过全部 signtool（node.exe/elevate.exe/uninstaller/Setup 四点），但 rcedit 正常写入图标与版本资源，安装与自动更新不受影响，代价是首次运行 SmartScreen 可能拦截（引导用户选「仍要运行」）。购买 OV/EV 证书后启用签名，无需改代码：

1. 仓库 Settings → Secrets 添加 `CSC_LINK`（pfx 证书的 base64）与 `CSC_KEY_PASSWORD`；
2. 重跑标签发布，release.yml 自动签名并加时间戳（CI 内构建时间与打包机时区无关）；
3. 产物自检会在检测到 `CSC_LINK` 时额外校验签名链为 Valid。

> appId `com.wbfm.desktop` 与 productName 已冻结：更改会被 electron-updater 识别为不同应用并切断跨版本更新链。
