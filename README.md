# WorkBuddyForMe

本地优先的**私人 AI 工作台 + 桌面陪伴角色**：用 Next.js 全栈 + Electron，把多模型对话、知识库 RAG、可视化工作流、对外服务、桌面 Agent、多智能体会议与长期陪伴角色装进一台电脑。默认不需要云账号，数据、密钥与向量索引留在本机。

> 当前版本：**v7.70.3**（2027-01-02，发布与质量基础设施补丁）｜桌面端：Windows 10/11 x64｜Web 模式可跨平台
> 本版主线：**发布与质量基础设施收口** —— 发布流水线加固（唯一草稿 + `--publish never` + 6 件资产对账）、GitHub 发布治理、Electron 打包态真机 E2E 22/22、Web E2E 分层（CI 冒烟子集 + nightly 全量）、公开副本文档门禁降级、导出水印版本兜底、Windows runner 单测加固与知识库深链修复；不改数据基线（schema 76 / 备份 16）。详见 [v7.70.3 发行说明](docs/roadmap/v7.70.3-release-notes.md) 与 [v7.70.0 发行说明](docs/roadmap/v7.70.0-release-notes.md)。

## v7 共同故事线：先确认，再回忆

- 按助手与本地周选择授权事件，生成有界、结构可校验的回顾草案；可编辑、确认、丢弃与重试。
- 确认只写故事回顾与审计，不自动写入 `memories`，不接入会议/剧场自动注入或每轮 system prompt。
- 撤权、归档、取代、TTL、删除或来源集合被裁剪时，整份回顾失效并清空标题/正文；备份恢复重新校验来源。
- 新增只读 `story_recall`，助手身份来自可信聊天上下文；输出有界、异常降级，不阻断普通聊天。

## v6 会演：角色登台与现场调度

从 v6.1 起，桌宠不再只有表情与站姿，而是能按剧本**登台演出**：

- **能登台**（v6.1）：表演引擎与 `Scene` 契约，台词、动作、表情、镜头按时间线编译执行。
- **演得更真**（v6.2–v6.6）：姿态归位、持物 grip 组件、桌边动作组、场景组与课桌，动作语义收归 `@wbfm/motion`。
- **住得下来**（v6.4–v6.5）：角色有独立房间与常驻场景，可在桌边、床边等位置长期停留。
- **演得有大小**（v6.9–v6.12）：道具扩容与场景组多实例、表演缩放、舞台行为解锁、临时角色客串与剧情化进退场。
- **串得住、看得懂**（v6.13–v6.15）：演出会话与内容注册表、会话复现与内容治理，稳态与技术债收口。
- **会排戏**（v6.16）：`Scene.director` 导演轨道把镜头 / 缩放 / 音乐 / 节奏编进剧本；一场 2–3 幕换景；编排评分 0–100，低分在入队前拒绝或降级。
- **看得清道具**（v6.17）：`camera.target = prop:<id>` 契约闭环，镜头可对准道具的持有 / 落点席位。
- **动得自然**（v6.18）：表情 / 口型 / 动作平滑过渡，道具随角色尺寸与演员锚点随形；`fit / refit / resize` 不再刷新骨骼 REST，发言者与镜头焦点分离。
- **同台参与**（v6.19）：舞台可直接点名、追问、排队和停止本轮；角色按各自形象与声线串行发言，双端状态校准与失败续发补齐。
- **记得同场**（v6.20）：会议分层记忆投影、会后候选确认、接收者授权、来源深链、撤回/删除与备份恢复。
- **共同故事线底座**（v6.21）：会议与演出统一事件身份，旧剧情状态幂等迁移，年表/线索管理、遗忘联动与备份 12；详见 [v6.21.0 发行说明](docs/roadmap/archive/v6/v6.21.0-release-notes.md)。

## 功能

### 对话与助手

- 多供应商、多模型接入；SSE 流式输出、Markdown / 代码高亮、中途停止与友好错误提示。
- 工具调用全程可观测，支持 HITL 授权、熔断与超时门控；工具循环 ≤ 5 轮。
- 待审批提醒：侧栏「工作台」折叠态与审批中心入口显示待审批数量（工作信号 SSE 实时推送 + 15 秒轮询兜底；审批中心允许/拒绝后即时同步），命令面板新增「审批中心」命令并在有待审批时显示数量。审批中心页头显示待审批计数，并可按来源（工具授权 / 流程审批 / 桌面授权 / 外部代理，仅展示当前存在的来源）筛选，来源清空后自动回到「全部」；列表支持多词搜索（标题/工具/参数/绑定/策略/动作/目标/范围/运行或对话 ID）并与来源筛选组合，可按「即将到期优先 / 最新创建优先」排序、显示结果计数（显示 X / Y 项），无匹配时可一键清除搜索与筛选（页头待审批计数始终为总数）。「有效期至」显示为本地化日期时间与相对倒计时（如「剩余 25 分钟 / 已过期 2 小时」），1 小时内到期或已过期分别标注「即将到期 / 已过期」徽标，页头汇总「N 项即将到期 / N 项已过期」并每 30 秒刷新倒计时；汇总徽标可点击切换筛选（只看已过期 / 即将到期，再点取消），与来源、搜索、排序组合生效；对应审批清空后自动回全部，无匹配可一键清除搜索与筛选。列表支持逐项勾选或全选当前结果后批量允许/拒绝：操作前弹出确认（拒绝为危险操作），确认后逐项处理并刷新，成功提示处理数量，部分失败时保留失败项选中并提示；选择在来源/搜索变化或审批消失后自动清理。侧栏「工作台」按钮同时显示运行中工作数量（共享工作信号 SSE；queued/running/waiting 计入，终态不计），tooltip 与无障碍描述带运行数；展开工作台后在导航入口上方列出正在运行的工作（默认最多 3 条，可按需展开全部/收起；需输入优先、最近更新在前，含来源徽标、标题/步骤/进度与深链；移动端仅保留运行数徽标）。存在需输入工作时运行数徽标转为警示色并在 tooltip/无障碍描述中说明需输入数量；失败类终态（60 秒保留窗口）不计入运行数，但会进入 tooltip/无障碍描述的「N 项失败」与展开后的「最近失败」列表（默认最多 2 条，可展开全部/收起，含来源徽标、标题、失败原因与深链）。
- 命令面板快速切换：导航覆盖全部侧栏模块入口（对话 / 任务 / 运行报告 / 审批中心 / 审计账本 / 计划 / 能力包 / 会议 / 工作流 / 知识库 / 助手 / 日常回顾 / 设置）；可按标题检索并切换最近 8 条工作台会话（置顶/最近排序，描述显示项目或助手上下文并纳入搜索关键词，直达 `/chat?conversation=` 深链）；「查看快捷键 / 全局检索 / 新建会话」行尾实时显示当前快捷键绑定（随自定义改键更新）。无搜索词时置顶「已固定」与「最近使用」：每行右侧固定列星标可固定/取消固定（最多 8 个，超限提示），搜索栏右侧「清空最近」可一键清空最近使用；固定与最近去重并持久化（刷新后保留）。搜索时匹配的已固定/最近使用命令同样优先展示（保持分区），其余匹配仍按原分组；清空最近按钮仅在无搜索词时显示。
- 联网工具按预算与权限门控：并发、分层抓取与上下文窗口缩放；意图分类结果与草稿建议可在对话中查看。
- 助手预设：系统提示、角色卡、温度 / topP / maxTokens、模型与知识库绑定、工具 / 技能白名单。
- 分支会话：从任意消息派生，八态状态机；并发 / 深度 / 会话树 Token 预算上限、终态回传、失败重试与归档。
- 对话中断或连接断开时，已生成内容保留并落库，不丢失部分结果。

### 知识库 RAG

- 支持 txt / md / pdf / docx 上传、网页剪藏与扫描件 OCR（vision / tesseract）。
- 自动分片与向量化（sqlite-vec），并结合 FTS 混合检索、RRF 融合与规则重排。
- 回答携带页 / 段 / 字符级引用，可回到原文；无 Embedding 模型时明确返回 422。
- 文档状态：`pending → processing → indexed / partial / failed`；失败可重试。
- 文档列表支持多词搜索（文件名/类型/来源 URL/错误与编译信息）、状态筛选（含「待重建」，仅列出当前存在的状态）与来源筛选（全部 / 本地上传 / 网页剪藏，带计数）；可按默认 / 最近上传 / 名称 / 分块最多排序（排序只重排当前结果，切换知识库重置）；显示「显示 X / Y 篇」计数，无匹配可一键清除搜索与筛选。首屏加载先显示加载态（不再闪现「还没有知识库」空态）；侧栏知识库行的编辑/删除操作常驻可见（悬停/聚焦加深），支持键盘 Tab 聚焦与触屏点击。

### Flow Studio

- 在画布上把知识检索、条件分支、LLM、工具、人工确认编排成确定的 DAG。
- 节点级试运行、发布 / 版本管理、运行记录与失败节点重放；支持单图并行度、checkpoint 续跑、节点重试与超时。
- 多定时与事件触发：每流程最多 5 条 cron（独立 IANA 时区），Webhook 与本地目录监听，复用单飞与错过补偿。
- 已发布流程可作为 `flow:<id>` 工具回到普通对话中，由助手调用并展示节点级子步骤。
- 流程卡片的编辑/删除操作常驻可见并带可访问名称（键盘 Tab 与触屏可达，悬停/聚焦时高亮）。

### Flow Serving 与 MCP

- 一键把已发布流程暴露为本地 HTTP API：同步 / 异步 invoke、轮询与 SSE。
- 独立端点密钥（sha256 存储、可轮换 / 吊销）、按 Key 限流、仅回环 Host 防护。
- MCP Server 支持 streamable HTTP 与 stdio 双承载，可被外部 MCP 客户端或应用自身发现调用。
- 无人值守触发按端点策略门控；默认拒绝写入 / 高危操作，鼠标 / 键盘 / 窗口类桌面工具永久禁止 API / MCP 调用。

### 桌面 Agent 与多智能体会议

- 桌面 Agent：目标 → 观察屏幕 → 决策 → 执行，支持逐步授权、急停与运行事件观测。
- 多智能体会议：manual / all / auto 三种调度，≤ 8 轮，串行语音 / 表情；首版不直连工具 / MCP / 知识库。

### 陪伴与形象

- 原创角色「雪团」「冉卡露丽」「菲比」（VRM）与 Live2D 样本模型；桌宠 / 主窗 / 舞台共享形象与表情。
- 角色卡、情绪三变量、亲密 / 信任关系、关系里程碑与长期记忆；角色卡与 `.wbfm-pack` 导入导出（纯 Markdown / 资源，不含代码）。
- 剧本引擎：受限 Scene 剧本池、生成队列（每日调用 / token 预算）、剧情线索与悬念、剧情日记与回顾。
- Utility 决策：按时段 / 心情 / 关系 / 工作信号 / 打扰成本选场，主动播放有预算与去重，决策理由可在设置页回看。
- 舞台小剧场：`/stage?stage=play` 三席 VRM 轮播；剧情分享卡叠加今日数据导出 PNG；桌面截图走原生保存框。
- 剧本演出：`Scene` 时间线驱动台词 / 动作 / 表情 / 镜头 / 音乐；导演轨道与多幕编排，编排评分把关生成质量。
- 道具与场景：道具注册表、场景组多实例、席位与客串进退场；道具可被持有，并成为镜头目标。
- 提醒与事件触发、不打扰开关（静音 / 隐藏 / 关闭主动说话即时生效）。
- 桌宠右键可发起聊天：问候 / 求安慰 / 陪我玩，主窗聚焦并预填草稿，发送仍由用户决定。
- 本地语音输入与朗读（sherpa-onnx，离线）；语音模型按需下载，雪团声线走 kokoro。
- 陪伴界面中英双语：私聊顶栏（标题/副标题/导演台/回到工作台）、独立私聊窗标题栏（窗口工具/静音/置顶/重置/最小化/关闭）、指挥模式摘要、通知关闭按钮与 OBS 403 兜底页在英文界面均使用英文文案（UX-03 陪伴主路径）。

### 设置、数据与安全

- 设置中心：供应商、模型、语音、MCP / 技能与更新检查。
- 快捷键：`Ctrl+K` 命令面板、`Ctrl+/` 快捷键浮层、`Ctrl+Shift+F` 全局检索、`Alt+1/2` 视图切换、`Alt+↑/↓` 会话切换、`Alt+Shift+N` 新建对话；快捷键浮层内可自定义这 11 个窗口内快捷键（含 `Alt+Shift+A` 审批中心、`Alt+Shift+S` 设置、`Alt+Shift+T` 切换主题；Ctrl/Cmd 或 Alt 组合，冲突/非法键校验、恢复默认、本地持久化），命令面板「查看快捷键 / 自定义快捷键」可直接打开浮层并直达改键模式。这 5 个侧栏快捷键在任意工作台页面生效：非对话页由全局宿主处理，`Alt+1/2` 写入视图记忆并跳到对话、`Alt+↑/↓` 按项目/最近视图顺序打开上/下一条会话、`Alt+Shift+N` 打开新对话草稿；输入框聚焦或对话框打开时忽略。新增的 3 个全局动作快捷键在任意工作台页面生效，命令面板「切换主题」直接翻转明暗并显示该键位。快捷键浮层编辑模式支持导出/导入 `wbfm-shortcuts.json`（校验 JSON/格式；非法/冲突项回退默认并提示自定义项数量），便于备份与跨设备迁移。已自定义的动作可点 ↺「恢复此项默认」（默认键被其他动作占用时提示冲突并保持原绑定，占用者释放后再恢复），其余自定义保留；「全部恢复默认」一次还原。
- API Key 加密落盘、脱敏显示；数据导出不包含密钥明文。
- 仅监听 `127.0.0.1`；Electron 托管模式校验 `X-WBFM-Token`。
- `contextIsolation` + `sandbox` + 无 `nodeIntegration`；出站请求带 SSRF 防护。
- 单机单用户，无云账号、无多租户。

## 技术栈

| 层 | 选型 |
|---|---|
| 运行时 | Node.js 24（`.nvmrc`；root engines ≥ 22.13）· pnpm 11.24 · Turborepo 2.5 |
| Web | Next.js 15.5.29（App Router + Route Handlers）· React 19.3.1 · TypeScript 5.9（strict）· Tailwind CSS 3.4 · Radix UI |
| 桌面 | Electron 45.0.0 · electron-builder 26.18.0 · electron-updater 6.8.11 · `@nut-tree-fork/nut-js` 4.2.6 |
| 数据 | better-sqlite3 · sqlite-vec（vec0）· SQLite WAL · 本地文件存储 |
| AI / 语音 | OpenAI-compatible · Ollama · sherpa-onnx-node |
| 质量 | Vitest · Playwright · ESLint 分层边界 · 单文件 ≤ 300 行门禁 |

## 架构

pnpm + Turborepo monorepo：

```text
apps/
  web/        Next.js 全栈应用（页面 + 300+ 个 API Route Handlers）
  desktop/    Electron 主进程、preload、打包
packages/
  shared/     领域类型 / Zod schema / 错误码
  config/     数据根与环境变量（唯一事实源）
  database/   SQLite 连接、迁移、仓储
  ai/         Provider 适配、HTTP / SSE 底座
  core/       业务编排（chat / RAG / flow / agent / memory / serving / tools / voice）
  voice/      sherpa-onnx 语音运行时
scripts/      工程脚本（行数门禁、发布归档等）
docs/         架构、开发、模块与版本方案
```

依赖方向：`apps/web → packages/core → 基础设施`；`apps/desktop → shared / config`。跨包只走公开面，`internal/**` 禁止跨层引用，由 ESLint `import/no-restricted-paths` 机械强制。

## 环境要求

- Node.js 24（推荐；`.nvmrc`），root `engines` 要求 ≥ 22.13。**已验证环境**：CI 使用 Node 24（`.nvmrc`）于 `ubuntu-latest`（质量/单测/E2E/验收）与 `windows-latest`（桌面单测/发布）；Node 22 与 macOS 由 CI 工作流的 `compat-matrix` 兼容矩阵实测（Node 22 on `ubuntu-latest`、macOS Node 24：安装 + `pnpm check` + 共享包单测）。
- pnpm 11.24（`packageManager`；可用 `corepack enable`）。
- Windows 10/11 x64（桌面打包）；Web 模式可在任意桌面平台运行。
- 可选：本地 Ollama 或 OpenAI-compatible 供应商；没有真实模型时可用 `WBFM_MOCK_AI=1` 跑通对话与 RAG。

## 快速开始

```powershell
# 安装依赖
pnpm install

# Web 开发模式（仅监听 127.0.0.1:42337）
pnpm dev:web

# 桌面开发模式（自动等待 Next 就绪后启动 Electron）
pnpm dev:desktop

# 或使用带环境自检的一键脚本（Windows PowerShell）
./scripts/dev-web.ps1
./scripts/dev-desktop.ps1
```

首次启动向导支持演示模式、厂商预设与本机 Ollama 探测；也可以在「设置 → 供应商」添加 OpenAI-compatible 供应商（baseURL / API Key）与模型，再回到「对话」开始使用。

剧本引擎与 `__petDebug` 调试面板需要构建期开关：

```powershell
$env:WBFM_PET_SCRIPT='1'; pnpm dev:desktop
```

舞台独立窗口可直接访问 `http://127.0.0.1:42337/stage?stage=play` 进入小剧场（`?run=` / `?meeting=` 分别观看协作与会议）。

## 对外服务示例

已发布流程可在编辑器中开启「对外服务」，密钥仅在创建 / 重置时展示一次：

```powershell
# 同步调用（超时自动转异步，响应头 X-WBFM-Async=1）
curl.exe -X POST "http://127.0.0.1:42337/api/public/flows/<key>/invoke" `
  -H "Authorization: Bearer <key>" -H "Content-Type: application/json" -d '{}'

# 异步调用 + 轮询
curl.exe -X POST "http://127.0.0.1:42337/api/public/flows/<key>/invoke?mode=async" `
  -H "Authorization: Bearer <key>" -H "Content-Type: application/json" -d '{}'
curl.exe "http://127.0.0.1:42337/api/public/flows/<key>/runs/<runId>" `
  -H "Authorization: Bearer <key>"
```

MCP 接入（支持 MCP 的客户端，或本应用「设置 → MCP 服务器」自举）：

```json
{
  "url": "http://127.0.0.1:42337/api/public/mcp",
  "headers": { "Authorization": "Bearer <key>" }
}
```

公开 API 仅绑定 `127.0.0.1`、不接受 Cookie、无 CORS 放行；写入 / 高危操作默认拒绝，需在端点策略中逐项加入白名单。stdio 承载在桌面安装版中可用。

## 构建与发布

```powershell
pnpm build          # 构建所有包与 Web（产物 apps/web/.next/standalone）
pnpm dist:win       # 归集 standalone 并产出 Windows NSIS 安装包
pnpm release:win    # 出包并归档产物
```

## 测试与质量

```powershell
pnpm check                # 全量静态门禁（typecheck/lint/行数/结构/环/域/引用/依赖/route/知识/坏链/环境/运行时与首屏预算等）
pnpm check:lines          # 仅行数门禁（含 --self-test）
pnpm check:scenes         # 剧本跨场景 lint + cue 时间线 golden
pnpm check:structure      # 目录预算 / 公开入口检查
pnpm check:cycles         # 循环依赖检查
pnpm check:ascii          # 文档框图宽度检查
pnpm test:unit            # 单元测试（覆盖率阈值阻断）
pnpm test:integration     # Web API 集成测试
pnpm test:e2e             # Web 关键路径 E2E
pnpm test:e2e:smoke       # Web E2E 冒烟子集（CI 每次推送/PR 跑 11 个关键 spec；全量在 nightly）
pnpm test:e2e:visual      # 视觉巡检截图（默认跳过，需显式开关）
pnpm test:e2e:desktop     # Electron 冒烟：构建 → 归集 → pack:dir → 启动断言
```

v7.70.3 验证证据（2027-01-02 更新）：`pnpm check` 全量静态门禁通过（私有检出与公开副本模拟）；`pnpm test:scripts` 243/243 通过；`pnpm build:web` 9/9 通过（standalone trace、runtime-dedupe、web-bundle-budget 三关）；Electron 打包态真机 E2E 22/22；Web E2E 冒烟子集（本地 CI 模式）43 例全过（43 passed，2.4m，0 flaky）；nightly 全量首跑 198 例（189 expected / 3 unexpected / 6 skipped / 0 flaky，30.0 分钟）；3 个失败修复后重新 dispatch nightly（run 53202013409）：**195 expected / 0 unexpected / 0 flaky / 3 skipped（视觉巡检按设计跳过）/ 0 重试，全量 41.6 分钟，acceptance / mutation / web-e2e 三 job 全 success**；本地 CI 模式三 spec 复跑 13/13；知识库深链回归测试 3/3；v7.70.3 已发布（Release 6 件资产、latest=v7.70.3），`release:reconcile --expect published --assets full --strict` 全量对账 PASS。详见 [v7.70.3 发行说明](docs/roadmap/v7.70.3-release-notes.md)。

质量门禁现状（2027-01-02 更新）：`pnpm lint` 10 个 workspace 包 ESLint warning 预算已全部归零（web 67→0：清零 44 条 `no-explicit-any` 与 23 条 `react-hooks/exhaustive-deps`），任何新增 warning 即阻断 lint；API 级集成测试 20→30 例（备份导出→预检→恢复全链路、审批收件箱/工具权限、知识库-项目-会话级联）；可靠性域变异测试实测 68.7% 并建立 `check:mutation-ratchet` 基线（nightly 阻断回归）；web 全量覆盖率补齐全局阈值（statements/lines 70、branches 80、functions 70；实测约 70.4%/81.6%/72.8%）；README 技术栈版本纳入 `check:docs-facts` 与 package.json 对齐校验；`compat-matrix` 将 Node 22 与 macOS 纳入 CI，`check:docs-facts` 同步校验 workflow 关键步骤命令；基线 `--update` 需人工确认（交互 `y` 或显式 `--confirm`，CI 禁止），`review:reminders` 将 `reviewBy` 到期/临近项写入 CI Job Summary；nightly `flaky-trend` 汇总最近 nightly 全量 E2E 的 flaky/失败/重试趋势（只读）；视觉巡检补齐 Windows 基线（`-win32.png`，`visual.yml` 双平台矩阵；并发改为工作流级 `heavy-playwright` 排队，修复矩阵两平台互相取消）；命令面板新增「自定义快捷键」直达改键模式并修复命令/快捷键打开浮层被 z-70 面板遮挡（命令执行后统一收起面板，Web E2E 冒烟 +3 例）；侧栏折叠工作台/审批中心入口与命令面板显示待审批数量（工作信号 SSE 即时同步、窗口内共享单连接、15 秒轮询兜底，审批中心允许/拒绝后即时同步；E2E 回归 +1 例）；命令面板支持最近会话快速切换（最多 8 条，标题可检索直达深链）与行尾实时快捷键提示（E2E 冒烟 +1 例）；命令面板导航补全全部侧栏模块入口、最近会话描述显示项目/助手上下文并纳入关键词；侧栏 5 项快捷键全局化（非对话页同样生效，E2E 新增 1 spec / 2 例，全量 65 spec / 215 例）；审批中心页头计数与来源筛选（approvals-v27 E2E +1 例）；审批中心多词搜索、到期/最新排序与结果计数（E2E +1 例）；审批到期时间本地化、临期/过期提示与页头汇总点击筛选（E2E 用例扩展）；审批多选与批量允许/拒绝（E2E +1 例）；知识库文档搜索与状态/待重建筛选（E2E 新增 1 spec / 1 例）；命令面板固定命令、清空最近使用与搜索态固定/最近加权（E2E 用例扩展）；工作台运行态计数、需输入/失败提醒与运行中/最近失败列表（来源徽标、展开全部/收起；共享工作信号 SSE，E2E 回归扩展）；快捷键配置导出/导入（E2E +1 例）；快捷键单项恢复默认与接力改键持久化修复（E2E +1 例）；知识库首屏加载态与知识库/流程列表悬停操作可达性（UX-01/UX-04；新增单测 4 例、E2E 用例扩展）；陪伴主路径英文化（UX-03 部分：私聊顶栏/独立窗标题栏/指挥模式摘要/通知关闭/403；英文严格覆盖 +5 例，E2E 用例扩展）；知识库文档来源筛选与排序（全部/本地/网页 + 默认/最近上传/名称/分块最多；单测 +5 例、E2E 用例扩展）；可自定义窗口内快捷键扩至 11 项（新增审批中心/设置/切换主题全局动作，命令面板「切换主题」改为真正切换并显示快捷键，E2E +1 例）；`pnpm check` 全链通过。

## 数据与隐私

- 数据根目录默认 `%USERPROFILE%\.workbuddy-for-me`；Electron 通过 `WBFM_DATA_ROOT` 注入 userData 路径。
- 数据根内含 SQLite 数据库、上传文件、语音模型与密钥密文；向量以 `sqlite-vec` 虚表保存在同一数据库。
- API Key 使用 safeStorage / AES-256-GCM 加密落盘，UI 只显示脱敏值，永不明文出参。
- 备份建议：退出应用后整目录复制；密钥密文与系统账户绑定，跨机恢复需重新录入供应商密钥。
- 服务仅监听回环地址；托管模式启用 `X-WBFM-Token`；桌面端启用 `contextIsolation`、`sandbox` 并禁用 `nodeIntegration`。

## 文档

> 本仓库对外的公开镜像只包含代码与 `docs/roadmap/` 发行说明；`blog/` 与 `docs/` 的其余内容属于内部资料，不随公开仓库分发。完整的架构、接口、模块与开发文档在私有镜像中维护。

- 发行说明：[全部版本索引](./docs/roadmap/README.md) ｜ [v7.70.3](docs/roadmap/v7.70.3-release-notes.md) ｜ [v7.70.0](docs/roadmap/v7.70.0-release-notes.md) ｜ [v6.21.0](docs/roadmap/archive/v6/v6.21.0-release-notes.md) ｜ [v6.19.0](docs/roadmap/archive/v6/v6.19.0-release-notes.md)
- 版本路线：[产品路线图](./docs/roadmap/README.md) ｜ [v6.14 起历史计划（已过期，仅存档）](./docs/roadmap/archive/next-versions-plan-v6.14-plus.md)
- 架构总览：见上方「架构」段落；依赖方向由 ESLint `import/no-restricted-paths` 机械强制
- 开发与测试：命令见上方「测试与质量」，细则文档在私有镜像 `docs/development.md`
- 桌宠实现教学：Electron 透明窗、Live2D / VRM 渲染与可配置行为（私有镜像 `docs/learn/desktop-pet-implementation.md`）

## 许可

代码采用 **PolyForm Noncommercial License 1.0.0**（见根 `LICENSE`），仅限非商业用途，不提供任何担保。

内置角色 VRM 模型「鲸鱼娘-雪团」（`apps/web/public/vrm/models/xuetuan.vrm`）、「运动健将-冉卡露丽」（`apps/web/public/vrm/models/rankaluli.vrm`）与「兔耳娘-菲比」（`apps/web/public/vrm/models/feibi.vrm`）单独采用 **CC BY-NC-SA 4.0**，不适用上述代码许可，详见 [ASSETS-LICENSE.md](./ASSETS-LICENSE.md)。

内置背景音乐全部来自 OpenGameArt 的 **CC0 1.0** 素材（11 首，可商用、可修改、可随项目分发，无需署名）；逐曲作者、来源页与处理方式见 [ASSETS-LICENSE.md](./ASSETS-LICENSE.md)。此前用于本机试听的豆包 App 生成曲目已移出发布目录，仅本地留档。
