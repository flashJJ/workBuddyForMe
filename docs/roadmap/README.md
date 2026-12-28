# 产品路线图与版本迭代方案

> 本文件夹保存发布记录、规划与候选；v0–v7 已发布总结与发行说明按大版本移入 [`archive/`](./archive/)。正式方案正文放 `docs/plan/vX.Y/`，发布后移入 `docs/plan/archive/vX/vX.Y/`。

## 规划原则

1. **一个版本一个主题**：不贪多，主题内做到闭环可用，拒绝半成品功能堆积。
2. **本地优先不动摇**：数据留在本机、无强制云服务、密钥不出本机——所有版本必须遵守的宪法。
3. **先疼后美**：优先解决「用起来单调/缺失」的能力断点，再做体验美化。
4. **延续工程宪法**：TS strict、单文件 ≤300 行、外部调用测试 mock、四层测试不降级。
5. **方案先于编码**：版本开工前方案必须经过取舍评审（Non-Goals 与功能清单同等重要）。
6. **候选与排期归档**：未排期候选放 `candidates/`，按创建顺序编号 `NN-slug.md`；一旦排期，移入 `scheduled/` 并命名为 `vX.Y-NN-slug.md`，同时登记到 `scheduled/README.md` 与下方索引；正式方案正文放 `docs/plan/vX.Y/`。

### 文档组织

| 位置 | 用途 |
|---|---|
| `docs/plan/vX.Y/` | 当前/进行中版本的方案、契约、实施记录与验收；发布后移入 `docs/plan/archive/vX/vX.Y/` |
| `roadmap/candidates/` | 未排期候选，`NN-slug.md`；只写问题、现状、可选方案与风险 |
| `roadmap/scheduled/` | 已排期候选归档，`vX.Y-NN-slug.md`；保留来源方案，方便追溯立项原因 |
| `roadmap/archive/vX/` | v0–v7 的版本总结与发行说明（v3 主要并入 plan） |
| `roadmap/` 根 | 跨版本规划、候选与总索引；当前版本发行说明发布后归档 |

- **单一事实源**：版本方案/任务/证据与归档迁移记录以 docs/plan/README.md 为唯一总索引；本文件管规划原则、当前状态、版本索引与发布叙事；冲突时以 git tag 与 plan tasks 为准并回改另一处。

## 当前状态

- **最新私库发布**：v7.34.0「动作生产体系与桌宠能力」（2026-12-24；schema 74 / 备份 15；[发行说明](./v7.34.0-release-notes.md)）；v7.1.0–v7.3.0、v7.10.0、v7.11.0、v7.21.0、v7.22.0、v7.34.0 已打私库 tag；v7.34.0 同时经 `publish-github.ps1` 重放脱敏推送 GitHub 公开副本与 tag，并由 tag 触发 Windows Release workflow（draft Release，结果以 Actions 为准）。
- **最新公开发布**：v7.0.0「共同故事线」（2026-12-09，schema 70 / 备份 13，GitHub Release `run 48181411665`）；公开副本代码与 tag 已随 v7.34.0 重放同步（draft Release 由 Release workflow 产出，未手工转正式）；更早版本见 [已发布记录归档](./archive/released-history.md)。
- **当前状态**：v7.34「动作生产体系与桌宠能力」已随 `v7.34.0` 发布（2026-12-24，[发行说明](./v7.34.0-release-notes.md)，方案）；v7.23–v7.33 的动作约束/语义探针、自创与 BOOTH 内置（46 条 VRMA）、场戏/行为调用与点击动作池合并随本版收口；各版计划与证据仍在 `docs/plan/v7.23`–`v7.34`（待归档），逐版状态见 [版本索引](#版本索引) 与 docs/plan/README.md；未排期候选见 [候选](./candidates/README.md)。**v7.35 已完成待发布**（整改重构优化：门禁补盲、去冗余、白名单治理、首批破环；候选 26，[正式计划](../plan/v7.35/README.md)）；**已实现待发布**：v7.36「任务可信」——候选 21 证据式任务完成判定（[正式计划](../plan/v7.36/README.md)）与候选 22 能力随会话绑定（[正式计划](../plan/v7.36/capability-binding/README.md)）均已实现并通过全量门禁与三包单测；v7.35 遗留 P1（死代码只读报告、`scripts/README.md` 总索引）已交付（[报告](../plan/v7.36/dead-exports-report.md)、[脚本索引](../../scripts/README.md)）；→ **已实现待发布**：v7.37「任务在手」（统一任务控制意图、进行中进度块、角色任务所有权；候选 23–25，[正式计划](../plan/v7.37/README.md)，M0–M4 完成并通过全量门禁与三包单测）；→ **已实现待发布**：v7.38「近处设防」（审批确认手势绑定、本地回环与桌面窗口边界加固、隔离网页私密字段/凭据 URL/动作复核；候选 27–29，[正式计划](../plan/v7.38/README.md)，M0–M4 完成并通过全量门禁与四包单测）；上述版本为 550W-MOSS-Live 代码调研 P0/P1 借鉴；→ **已实现待发布**：v7.39「三态在握」（三模式状态机与桌面让出、待机隐私门、按所有权停止清理；候选 30–32，[正式计划](../plan/v7.39/README.md)，M0–M4 完成并通过全量门禁与四包单测）；→ **已实现待发布**：v7.40「项目成册」（Project 实体、会话归属、项目分组侧栏与项目上下文；候选 33 方案 A，[正式计划](../plan/v7.40/README.md)，M0–M4 全部完成并验证：数据层 / API、项目上下文、侧栏 / 头部、备份 schema 16 与旧备份兼容）；→ **已实现待发布**：v7.41「项目成册·深化」（侧栏运行态与交互、历史会话批量显式归入项目、全局搜索按项目筛选；候选 34，[正式计划](../plan/v7.41/README.md)，M0–M3 全部完成并验证）；→ **已实现待发布**：v7.42「项目工作目录绑定」（项目显式绑定本地目录、服务端复用 `resolveWorkspacePath` + 敏感目录拒绝、弹窗 / 头部上下文条 / 提示词块可见并声明不授权、目录可用性 stat 与头部不可用提示、任务启动表单显式引用、不扫描 / 不索引 / 备份不导出；候选 35，[正式计划](../plan/v7.42/README.md)，M0–M3 全部完成并验证）；→ **已实现待发布**：v7.43「项目智能归类」（未分组工作会话显式触发 AI 只读建议 existing/new/none、弹窗显式采纳或新建并归入；不自动写归属、不落库、无迁移；候选 36，[正式计划](../plan/v7.43/README.md)，M0–M3 全部完成并通过全量测试与门禁）；→ **已实现待发布**：v7.44「项目模板」（新建项目弹窗 4 个内置只读模板预填名称 / 图标 / 描述 / 项目约定，可修改；编辑态不显示；无迁移 / 无 API / 不授权；候选 37，[正式计划](../plan/v7.44/README.md)，M0–M1 完成并验证）；→ **已实现待发布**：v7.45「项目概览」（项目菜单只读概览：描述 / 约定 / 默认助手 / 知识库 / 工作目录可用性 / 最近会话；点击会话跳转、编辑项目切换；无迁移 / 无新 API / 无写请求；候选 38，[正式计划](../plan/v7.45/README.md)，M0–M1 完成并验证）；→ **已实现待发布**：v7.46「工作目录 V2」（项目概览「查看目录条目」只读顶层预览：仅直接子项名称 / 类型 / 大小，上限 100 并标记截断，不递归 / 不读内容 / 不跟随符号链接 / 不索引 / 不授权；新增只读 entries 接口；无迁移；候选 39，[正式计划](../plan/v7.46/README.md)，M0–M1 完成并验证）；→ **已实现待发布**：v7.47「批量项目建议」（未分组分组头「AI 批量建议」只读分析最近 8 条未分组工作会话，逐条给出 existing/new/none 建议；弹窗仅逐条显式采纳 / 新建并归入，成功后移除；无自动归类 / 无全部采纳 / 无迁移；候选 40，[正式计划](../plan/v7.47/README.md)，M0–M1 完成并验证）；→ **已实现待发布**：v7.48「热点清零」（5 个 260+ 预警文件行为保持拆分：projects 测试用例迁移、task-start-form 工作目录子组件、chat-orchestrator 开流前准备生成器、编排器测试夹具、tool-runtime 工具目录；测试断言零改，260+ 预警 5→0，无新增白名单与 legacy 计数；无行为 / API / i18n 变更；候选 41，[正式计划](../plan/v7.48/README.md)，M0–M1 完成并验证）；→ **已实现待发布**：v7.49「工作目录 V3」（项目概览目录条目逐文件显式勾选顶层普通文件导入项目已绑定知识库：仅显式所选、受支持文档类型、单批 ≤10、单文件 ≤20MB；拒绝路径分隔符 / 符号链接 / 目录 / 未绑定知识库，不自动扫描不递归不授权；复用现有文档登记与后台摄入；无迁移 / 无 schema / 无备份变更；候选 42，[正式计划](../plan/v7.49/README.md)，M0–M1 完成并验证）；→ **已实现待发布**：v7.50「工作目录 V4」（项目概览顶层文本文件只读预览：仅显式点击、受支持文本类型、≤128KB、UTF-8 纯文本，拒绝路径分隔符 / 符号链接 / 目录 / 二进制 / 超限，不递归不修改文件不写库不授权；无迁移 / 无 schema / 无备份变更；候选 43，[正式计划](../plan/v7.50/README.md)，M0–M1 完成并验证）。详见 [已排期索引](./scheduled/README.md)。
- **已收口与边界**：v7.4（带 blocked）、v7.5（M0 收尾，M1 no-go/blocked）、v7.6（决策门未通过，由 v7.7–v7.9 承接）、v7.7（条件通过并关闭放行）、v7.8（步态判伪与漫游）、v7.9（只读观察窄切片）、v7.10（授权执行）、v7.11（窗口栖居受限 go）、v7.12–v7.21（合并随 v7.21.0 发布：她的生活/日常、零配置傻瓜包、开发提速四连与清门禁、归位与瘦身）、v7.22（补票与轻装：验收补证、长文件 310→0 清零、桌宠 xxs/xs 尺寸与 320×480 窗口；随 v7.22.0 发布）、v7.71（统一交互总纲）；多实例 DB 租约、剧场自动引用、自动写记忆、逐角色矩阵等后续另行立项。
- **数据库与归档**：v7.22.0 为 schema 74 / 备份 15；v7.40 开发中升至 schema 75（`v075-projects`）/ 备份 16（`projects.json` 与会话 `projectId / pinned / archivedAt`，旧备份缺省未分组）；v7.42 开发中升至 schema 76（`v076-project-working-directory`，`projects.working_directory`），备份 schema 仍为 16 且不导出 / 不恢复本地目录绑定；历史会议默认关闭记忆读取/整理。v0–v7 规划/博客/发行说明与 `docs/plan/archive/v7/`（v7.0–v7.11、v7.12–v7.21、v7.22、v7.71）已归档，见 plan 迁移记录。
- **v7.51 发布收口（文档）**：v7.35–v7.50 共 16 个连续迭代的合并发布文档已整理：[v7.51.0 发行说明](./v7.51.0-release-notes.md) · [版本矩阵](./v7.51.0-version-matrix.md)；最终数据基线 schema 76 / 备份 16；当前版本号仍 7.34.0、最新私库 tag 仍 `v7.34.0`，版本号同步 7.51.0 / 私库 tag / GitHub 重放 / Windows 安装包 / NAS 部署待发布执行。
- **收敛治理进度（v7.52–v7.55 全部实现待发布）**：v7.52 有效语境与全局默认层（候选 44，[方案](../plan/v7.52/README.md)）· v7.53 能力作用域与有效能力视图（候选 45，[方案](../plan/v7.53/README.md)）· v7.54 多语境契约与任务/工作流接线（候选 46，[方案](../plan/v7.54/README.md)）· v7.55 绑定生命周期与引用完整性（候选 47，[方案](../plan/v7.55/README.md)）；来源审计 [v7.52–v7.55 收敛审计](./convergence-audit-v7.52-v7.55.md)；无 schema 迁移。
- **竞品调研（交互层）**：[Grok Bot / OpenAI Dots 交互层结构调研与借鉴](./competitor-interaction-layer-2026-12.md)（2026-12-27，调研完成；供交互层优化与能力作用域设计参考）。
- **WBFM Ops 控制面进度**：v7.56 命令注册表与只读诊断（候选 48，[方案](../plan/v7.56/README.md)，已实现待发布）· v7.57 安全写入与确认卡（候选 49，[方案](../plan/v7.57/README.md)，已实现待发布）· v7.58 配置/复合场景与 MCP 外显（候选 50，[方案](../plan/v7.58/README.md)，已实现待发布；三连版本开发完成）· v7.59 页面版指挥模式入口与引导（候选 51，[方案](../plan/v7.59/README.md)，已实现待发布）· v7.60 配置能力扩展与确认弹框排版修复（候选 52，[方案](../plan/v7.60/README.md)，已实现待发布）· v7.61 日常代办：日程/助手/文档/会话/急停/桌宠与记忆偏好（候选 53，[方案](../plan/v7.61/README.md)，已实现待发布）· v7.62 桌宠自操控与记忆：pet.* 表演/舒适度、背景舞台、VRM/声音卡、记忆与自我（候选 54，[方案](../plan/v7.62/README.md)，已实现待发布）· v7.63 自动化治理与真实 Ops MCP 端点（候选 55，[方案](../plan/v7.63/README.md)，已实现待发布；v7.61–v7.63 三连开发完成）。
- **桌宠桌面深度交互进度**：v7.67 主动观察、场景理解与受控回应（候选 56，[方案](../plan/v7.67/README.md) · [来源候选](./scheduled/v7.67-56-desktop-deep-interaction.md)，M0–M5 已完成（2026-12-28；M5 真机项 UNCOVERED 如实登记）；补齐 v7.9 观察骨架缺失的调度器/内存遮罩采集/本地优先视觉分析/内部环回分析通道，落地单次入口→摘要→短气泡、可停止、短 TTL 场景 store 与对话追问引用、深度回应表现计划与只读提案卡/写隔离、独立复核修复与隐私/性能自动化验收；写操作仍走 v7.10 授权）。
- **桌宠观察事件队列进度**：v7.68 不抢占的优先级调度与稀有高价值回应（候选 57，[方案](../plan/v7.68/README.md) · [来源候选](./scheduled/v7.68-57-observation-event-queue.md)，M0–M3 已完成（2026-12-28；真机矩阵项 UNCOVERED 如实登记））；单展示槽 + 优先级待展示队列替代冷却/占用即丢弃（`user_once > high > normal`、`low` 仅入短 TTL 场景 store），同指纹 10 分钟冷却保留、全局 5 分钟仅限制 normal、high 守 30 秒自身间隔，硬门禁清队不补播/软门禁暂缓/过期丢弃与脱敏审计；不改 DB/依赖/采集/视觉/授权/写隔离。
- **稳定性与 Bug Bash 进度**：v7.69 体系化排查与跨层修复（候选 58，[方案](../plan/v7.69/README.md) · [Runbook](../runbooks/bug-hunt.md) · [来源候选](./scheduled/v7.69-58-bug-hunt-stability.md)，M0–M2 已完成（2026-12-28；已提交推送私有远端））：新增 7 视角 Bug Hunt runbook、只读 `pnpm bughunt:inventory` 工作单与单测；承接并修复 B-222–B-228（失败路径/多屏/审计面板/在途单飞/输出与请求体上限/遮罩外扩）；修复 B-229 对话单次观察携带设置快照与 B-230 sandbox host 单飞/HostAccess 复用撤销 ACL/宿主退出代际隔离；不改 DB/依赖/采集视觉授权面。
- **发布节奏**：私有镜像只推 tencent/工蜂与 gitea/NAS；GitHub 公开副本仅由 `scripts/publish-github.ps1` 逐条重放脱敏提交（排除 `blog/` 与 `docs/`，`docs/roadmap/` 例外），禁止直接推送本地 `main` 到 `origin`。

## 版本索引

| 版本 | 主题 | 状态 | 日期 | 方案 | 发行说明 | 博客 | Tag |
|---|---|---|---|---|---|---|---|
| v0.1 | 闭环：本地 AI 工作台最小可用 | ✅ 已发布 | 2026-09-21 | — | — | 博客 | `v0.1` |
| v0.2 | 会动手、能离线：工具调用 + 本地模型 | ✅ 已发布 | 2026-09-21 | [方案](./archive/v0/v0.2-tool-calling-and-ollama.md) · [执行计划](./archive/v0/v0.2-execution-plan.md) | — | 博客 | `v0.2` |
| v0.3 | 什么都能读：多模态视觉对话与 Office 解析 | ✅ 已发布 | 2026-09-22 | [方案](./archive/v0/v0.3-multimodal-and-rich-docs.md) | — | 博客 | `v0.3.0` |
| v0.4 | 数据随身：备份/分享/自动更新 + OCR + 命令面板 | ✅ 已发布 | 2026-09 | [方案](./archive/v0/v0.4-data-portability-and-updates.md) | — | 博客 | — |
| v0.5 | 记得住：长期记忆 + 上下文工程 | ✅ 已发布 | 2026-09-27 | [方案](./archive/v0/v0.5-memory-and-context.md) · [总结](./archive/v0/v0.5-release-summary.md) | — | 博客 | `v0.5.0` |
| v0.6 | 会接活：MCP + 技能包 + 权限确认 | ✅ 已发布 | 2026-09-28 | [方案](./archive/v0/v0.6-skills-and-mcp.md) | — | 博客 | `v0.6.0` |
| v0.7 | 看得见、动得了手：桌面 Agent | ✅ 已发布 | 2026-09-30 | [方案](./archive/v0/v0.7-computer-agent.md) | — | 博客 | `v0.7.0` |
| v0.8 | Flow Studio：可视化工作流 DAG | ✅ 已发布 | 2026-10-05 | [方案](./archive/v0/v0.8-flow-studio.md) · [总结](./archive/v0/v0.8-release-summary.md) | — | 博客 | `v0.8.0` |
| v0.9 | Flow Serving：执行解耦 + 本地 API/MCP | ✅ 已发布 | 2026-10-06 | [方案](./archive/v0/v0.9-flow-serving.md) · [总结](./archive/v0/v0.9-release-summary.md) | — | 博客 | `v0.9.0` |
| v1.0 | 会说话的桌面伙伴：本地语音 + Live2D + 桌宠 | ✅ 已发布 | 2026-10-08 | 方案 · [总结](./archive/v1/v1.0-release-summary.md) | — | 博客 | `v1.0.0` |
| v1.1 | 内部加固：分层强制、工具结果压缩与契约防漂移 | ✅ 已发布 | 2026-10-09 | 方案 · [总结](./archive/v1/v1.1-release-summary.md) | — | 博客 | `v1.1.0` |
| v1.2 | 正式发布打磨：安装器、签名双态与发布流水线 | ✅ 已发布 | 2026-10-10 | 方案 · [总结](./archive/v1/v1.2-release-summary.md) | [EN](./archive/v1/v1.2-release-notes-en.md) | 博客 | `v1.2.0` |
| v1.3 | 知识变厚：编译式 RAG 与知识治理 | ✅ 已完成（无 tag） | 2026-10 | 方案 · [总结](./archive/v1/v1.3-release-summary.md) | [EN](./archive/v1/v1.3-release-notes-en.md) | 博客 | — |
| v1.4 | 会分工：规划/执行/审查最小多智能体协作 | ✅ 已发布 | 2026-10-11 | 方案 · [总结](./archive/v1/v1.4-release-summary.md) | [EN](./archive/v1/v1.4-release-notes-en.md) | 博客 | `v1.4.0` |
| v1.5 | 真机打磨：多库联合检索、弱模型协作收敛与语音热修 | ✅ 已完成（无 tag） | 2026-10-12 | [总结](./archive/v1/v1.5-release-summary.md) | — | 博客 | — |
| v1.6 | 有情绪：跨回合心情/关系状态机 + 弱模型安全情绪协议 | ✅ 已发布 | 2026-10-13 | 分册 · [总结](./archive/v1/v1.6-release-summary.md) | [EN](./archive/v1/v1.6-release-notes-en.md) | — | `v1.6.0` |
| v1.7 | 有仪式：声明式剧情引擎、角色化提醒与打扰率统计 | ✅ 已发布 | 2026-10-14 | 分册 · [总结](./archive/v1/v1.7-release-summary.md) | [EN](./archive/v1/v1.7-release-notes-en.md) | — | `v1.7.0` |
| v2.0 | 有羁绊：关系双轴演算、VRM 形象与 mod 生态 | ✅ 已发布 | 2026-10-16 | 方案 · [总结](./archive/v2/v2.0-release-summary.md) | [EN](./archive/v2/v2.0-release-notes-en.md) | — | `v2.0.0` |
| v2.1 | 会动：待机动作导入、动作池轮播与点击触发 | ✅ 已发布 | 2026-10-17 | [总结](./archive/v2/v2.1-release-summary.md) | [EN](./archive/v2/v2.1-release-notes-en.md) | 博客 | `v2.1.0` |
| v2.2 | 有手感：动作段调度、状态驱动待机与交互动画图 | ✅ 已发布 | 2026-10-18 | 方案 · [总结](./archive/v2/v2.2-release-summary.md) | [EN](./archive/v2/v2.2-release-notes-en.md) | 博客 | `v2.2.0` |
| v2.3 | 用起来顺手：控件统一、窄窗响应式与开箱内容 | ✅ 已并入 v2.4.0 | 2026-10 | 方案 · [总结](./archive/v2/v2.3-release-summary.md) | — | 博客 | 随 `v2.4.0` |
| v2.4 | 装完即用：零配置首启、模板可触达与语音开箱 | ✅ 已发布 | 2026-10-22 | 方案 · [总结](./archive/v2/v2.4-release-summary.md) | [EN](./archive/v2/v2.4-release-notes-en.md) | 博客 | `v2.4.0` |
| v2.5 | 稳固底座：Next 15.5.28 安全升级与 Electron 44 换代 | ✅ 已发布 | 2026-10-22 | 方案 · 安全基线 | — | 博客 | `v2.5.0` |
| v2.6 | 会沉淀：会议结论/行动项 + 记忆溯源 + Electron 45 | ✅ 已发布 | 2026-10-28 | 方案 · [总结](./archive/v2/v2.6-release-summary.md) | [EN](./archive/v2/v2.6-release-notes-en.md) | 博客 | `v2.6.0` |
| v2.7 | 会汇报：WorkSignal + 桌宠工作态 + 审批中心 | ✅ 已并入 v2.10.0 | 2026-10-29 | 路线 · M5 | — | 博客 | 随 `v2.10.0` |
| v2.8 | 会计划：服务端持久作业 + 目标/计划/待办 | ✅ 已并入 v2.10.0 | 2026-10-29 | M0 · M5 | — | 博客 | 随 `v2.10.0` |
| v2.9 | 可复盘：事件日志 + 检索导出 + 大输出溢出 | ✅ 已并入 v2.10.0 | 2026-10-29 | M0 · M5 | — | 博客 | 随 `v2.10.0` |
| v2.10 | 可扩展：能力包 + 外部代理接口缝 | ✅ 已发布 | 2026-10-29 | 路线 · [总结](./archive/v2/v2.10-release-summary.md) | [EN](./archive/v2/v2.10-release-notes-en.md) | 博客 | `v2.10.0` |
| v2.11 | 可扩展 II：六类 effect 全接通 + 本地 CLI 外部代理 | ✅ 已发布 | 2026-10-30 | 方案 · [总结](./archive/v2/v2.11-release-summary.md) | [发行说明](./archive/v2/v2.11-release-notes.md) | 博客 | `v2.11.0` |
| v2.12 | 可扩展 III：能力包签名、升级回滚与健康自检 | ✅ 已发布 | 2026-10-30 | 方案 · [总结](./archive/v2/v2.12-release-summary.md) | [发行说明](./archive/v2/v2.12-release-notes.md) | 博客 | `v2.12.0` |
| v2.13 | 可治理的 Agent：五档模式、策略即代码与审计账本 | ✅ 已发布 | 2026-10-31 | 方案 · [总结](./archive/v2/v2.13-release-summary.md) | [发行说明](./archive/v2/v2.13-release-notes.md) | 博客 | `v2.13.0` |
| v2.14 | 可维护：能升级、能回退、能定位、能对账 | ✅ 已发布 | 2026-10-31 | 方案 · [总结](./archive/v2/v2.14-release-summary.md) | [发行说明](./archive/v2/v2.14-release-notes.md) | 博客 | `v2.14.0` |
| v2.15 | 可运营：历史可清理、证据可锚定、凭证可轮换 | ✅ 已发布 | 2026-11-01 | 方案 · [总结](./archive/v2/v2.15-release-summary.md) | [发行说明](./archive/v2/v2.15-release-notes.md) | 博客 | `v2.15.0` |
| v2.16 | 可导航：目录按能力收拢、入口统一与结构门禁 | ✅ 已发布 | 2026-11-01 | 方案 · [总结](./archive/v2/v2.16-release-summary.md) | [发行说明](./archive/v2/v2.16-release-notes.md) | 博客 | `v2.16.0` |
| v2.17 | 可连通：厂商能力矩阵 + 内置联网工具与能力代理 | ✅ 已发布 | 2026-11-02 | 方案 · [总结](./archive/v2/v2.17-release-summary.md) | [发行说明](./archive/v2/v2.17-release-notes.md) | 博客 | `v2.17.0` |
| v2.18 | 可交付：图表、内容包与有出处的产物 | ✅ 已发布 | 2026-11-02 | 方案 · [总结](./archive/v2/v2.18-release-summary.md) | [发行说明](./archive/v2/v2.18-release-notes.md) | 博客 | `v2.18.0` |
| v2.19 | 看得懂文档：深度解析与可信 RAG | ✅ 已发布 | 2026-11-03 | 方案 · [总结](./archive/v2/v2.19-release-summary.md) | [发行说明](./archive/v2/v2.19-release-notes.md) | 博客 | `v2.19.0` |
| v2.20 | 看得见、分得清：过程图、光线与阶段化会话 | ✅ 已发布 | 2026-11-04 | 方案 · [总结](./archive/v2/v2.20-release-summary.md) | [发行说明](./archive/v2/v2.20-release-notes.md) | 博客 | `v2.20.0` |
| v2.21 | 会并行：自由分支会话与回传 | ✅ 已发布 | 2026-11-04 | 方案 | [发行说明](./archive/v2/v2.21-release-notes.md) | 博客 | `v2.21.0` |
| v2.22 | 收口：分支事件备份、终态回传与预算熔断 | ✅ 已发布 | 2026-11-04 | 方案 | [发行说明](./archive/v2/v2.22-release-notes.md) | 博客 | `v2.22.0` |
| v2.23 | 质感升级与桌面常驻托盘 | ✅ 已发布 | 2026-11-06 | 方案 | [发行说明](./archive/v2/v2.23-release-notes.md) | 博客 | `v2.23.0` |
| v2.24 | 过程可读、能力可用：工具体验收口与 MCP 生态 | ✅ 已发布 | 2026-11-07 | 方案 | [发行说明](./archive/v2/v2.24-release-notes.md) | 博客 | `v2.24.0` |
| v2.25 | 回归修复：舞台拖动、引用折叠、PTT 与 SearXNG 探测 | ✅ 已并入 v2.35.0 | 2026-11 | — | — | — | 随 `v2.35.0` |
| v2.26 | 记得久、说得清：双时态记忆、混合召回与分层压缩 | ✅ 已发布 | 2026-11-08 | 方案 | [发行说明](./archive/v2/v2.26-release-notes.md) | 博客 | `v2.26.0` |
| v2.27 | 答得可查：行内引用角标、来源定位与回合运行摘要 | ✅ 已发布 | 2026-11-09 | 方案 | [发行说明](./archive/v2/v2.27-release-notes.md) | 博客 | `v2.27.0` |
| v2.28 | 记忆可管：统计前端、审计轮转与约束撤销 | ✅ 已并入 v2.29.0 | 2026-11-09 | 方案 | [发行说明](./archive/v2/v2.28-release-notes.md) | 博客 | 随 `v2.29.0` |
| v2.29 | 文档可信：存量重解析、质量标记与低质收口 | ✅ 已发布 | 2026-11-09 | 方案 | [发行说明](./archive/v2/v2.29-release-notes.md) | 博客 | `v2.29.0` |
| v2.30 | 能力补齐：能力可见、审批可读与产物收口 | ✅ 已发布 | 2026-11-09 | 方案 | [发行说明](./archive/v2/v2.30-release-notes.md) | 博客 | `v2.30.0` |
| v2.31 | 记忆成图：关系边、一跳召回与空闲整理 | ✅ 已发布 | 2026-11-09 | 方案 | [发行说明](./archive/v2/v2.31-release-notes.md) | 博客 | `v2.31.0` |
| v2.32 | 数据可带走：预检前置、备份补全与产物打包 | ✅ 已并入 v2.33.0 | 2026-11-09 | 方案 | [v2.33 说明](./archive/v2/v2.33-release-notes.md) | 博客 | 随 `v2.33.0` |
| v2.33 | 备份可托付：加密归档、引用计数与恢复核对 | ✅ 已发布 | 2026-11-09 | 方案 | [发行说明](./archive/v2/v2.33-release-notes.md) | 博客 | `v2.33.0` |
| v2.34 | 备份可续：增量归档、链式恢复与基线完整性 | ✅ 已发布 | 2026-11-09 | 方案 | [发行说明](./archive/v2/v2.34.0-release-notes.md) | 博客 | `v2.34.0` |
| v2.35 | 回归修复与朗读：补合 v2.25 分支、会话朗读入口 | ✅ 已发布 | 2026-11-09 | — | [发行说明](./archive/v2/v2.35.0-release-notes.md) | — | `v2.35.0` |
| v3.0 | 肥鱼计划：原创鲸鱼娘陪伴（剧本/决策/小剧场） | ✅ 已发布 | 2026-11-14 | 方案 · 总结 | 发行说明 | 博客 | `v3.0.0` |
| v3.1 | 可插拔前置：能力/provider 注册表与动效内容注入 | ✅ 已发布 | 2026-11-15 | 方案 · 总结 | 发行说明 | 博客 | `v3.1.0` |
| v4.0 | 平台化一期：依赖拓扑、内容包与发布校验 | ✅ 已发布 | 2026-11-15 | 方案 · 总结 | 发行说明 | 博客 | `v4.0.0` |
| v4.1 | 陪伴质量可回放、性能预算可门禁 | ✅ 已发布 | 2026-11-16 | 方案 · 总结 | 发行说明 | 博客 | `v4.1.0` |
| v4.2 | 统一音频导演 | ✅ 已发布 | 2026-11-16 | 方案 · 总结 | 发行说明 | 博客 | `v4.2.0` |
| v4.3 | 内容与资产收口 | ✅ 已发布 | 2026-11-17 | 方案 · 总结 | 发行说明 | 博客 | `v4.3.0` |
| v4.4 | 背景与壁纸 | ✅ 已发布 | 2026-11-17 | 方案 · 总结 | 发行说明 | 博客 | `v4.4.0` |
| v4.5 | 一眼启动：启动画面、首启短片与视频壁纸 | ✅ 已发布 | 2026-11-17 | 方案 · 总结 | 发行说明 | 博客 | `v4.5.1` |
| v4.6 | 声线有归属：导入 VRM 声线绑定与 TTS 提效 | ✅ 已发布 | 2026-11-18 | 方案 · 总结 | 发行说明 | 博客 | `v4.6.0` |
| v4.6.1 | 模型下载修复：固定版本、断点续传与哈希校验 | ✅ 已并入 v4.10.0 | 2026-11-19 | 方案 | — | 博客 | 随 `v4.10.0` |
| v4.7 | 任务有上下文、能续跑：注入、压缩与检查点 | ✅ 已并入 v4.10.0 | 2026-11-19 | 方案 · 总结 | — | 博客 | 随 `v4.10.0` |
| v4.8 | 对话有策略：意图路由、按意图装配与压缩事件化 | ✅ 已并入 v4.10.0 | 2026-11-19 | 方案 · 总结 | — | 博客 | 随 `v4.10.0` |
| v4.9 | 统一上下文控制器：场景预算、提示词装包与快照 | ✅ 已并入 v4.10.0 | 2026-11-19 | 方案 · 总结 | — | 博客 | 随 `v4.10.0` |
| v4.10 | 上下文可见：跨场景快照面板、截断解释与拆分 | ✅ 已发布 | 2026-11-19 | 方案 · 总结 | [发行说明](archive/v4/v4.10.0-release-notes.md) | 博客 | `v4.10.0` |
| v4.11 | 联网有预算：抓取权限、并发、分层返回与窗口 | ✅ 已并入 v4.15.0 | 2026-11-20 | 方案 · 验收方案 | [v4.15 说明](archive/v4/v4.15.0-release-notes.md) | 博客 | 随 `v4.15.0` |
| v4.12 | 接线与意图可观测：hintApplied 与草稿建议 | ✅ 已并入 v4.15.0 | 2026-11-20 | 方案 | [v4.15 说明](archive/v4/v4.15.0-release-notes.md) | 博客 | 随 `v4.15.0` |
| v4.13 | 代码健康度：产物导出、热点拆分与门禁补强 | ✅ 已并入 v4.15.0 | 2026-11-20 | 方案 | [v4.15 说明](archive/v4/v4.15.0-release-notes.md) | 博客 | 随 `v4.15.0` |
| v4.14 | 桌宠动作接线与视觉巡检选型（纯规划） | ✅ 已并入 v4.15.0 | 2026-11-20 | 规格 · 任务 | [v4.15 说明](archive/v4/v4.15.0-release-notes.md) | — | 随 `v4.15.0` |
| v4.15 | 动作契约收口、桌宠发起聊天与视觉巡检 L1 | ✅ 已发布 | 2026-11-20 | 规格 · 任务 · 总结 | [发行说明](archive/v4/v4.15.0-release-notes.md) | 博客 | `v4.15.0` |
| v4.16 | CI 稳定性：验收退出、超时隔离、E2E 重试与基线 | ✅ 已完成（无 tag） | 2026-11-20 | 规格 · 任务 | — | — | — |
| v4.17 | 用得顺：限制可视化、错误可恢复与检索复用 | ✅ 已发布 | 2026-11-21 | 规格 · 任务 · 总结 | [发行说明](archive/v4/v4.17.0-release-notes.md) | 博客 | `v4.17.0` |
| v4.18 | 稳、找得到、可评测：故障恢复、跨域检索与回放 | ✅ 已发布 | 2026-11-22 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v4/v4.18.0-release-notes.md) | 博客 | `v4.18.0` |
| v4.19 | 补完：备用模型链、供应商健康度与回放对比 | ✅ 已发布 | 2026-11-22 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v4/v4.19.0-release-notes.md) | 博客 | `v4.19.0` |
| v4.20 | 快：首答与长会话体感 | ✅ 已发布 | 2026-11-22 | 选题 · 规格 · 契约 · 任务 · 总结 · 性能基线 | [发行说明](archive/v4/v4.20.0-release-notes.md) | 博客 | `v4.20.0` |
| v4.21 | 记得住、管得住：统一召回、冲突裁决与治理 | ✅ 已发布 | 2026-11-23 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v4/v4.21.0-release-notes.md) | 博客 | `v4.21.0` |
| v4.22 | 会编排：Controller Pipeline 与并行调度 | ✅ 已发布 | 2026-11-23 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v4/v4.22.0-release-notes.md) | 博客 | `v4.22.0` |
| v4.23 | 会扛事：Flow 持久化执行、续跑与节点超时 | ✅ 已发布 | 2026-11-23 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v4/v4.23.0-release-notes.md) | 博客 | `v4.23.0` |
| v4.24 | 会守时：cron 定时触发、持久化调度与错过补偿 | ✅ 已发布 | 2026-11-23 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v4/v4.24.0-release-notes.md) | 博客 | `v4.24.0` |
| v4.25 | 会来事：Webhook 与本地文件监听触发 | ✅ 已发布 | 2026-11-23 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v4/v4.25.0-release-notes.md) | 博客 | `v4.25.0` |
| v4.25.1 | 品牌一致性补丁：安装包与文档统一 WorkBuddyForMe | ✅ 已发布 | 2026-11-23 | v4.25 方案 | [补丁说明](archive/v4/v4.25.1-release-notes.md) | — | `v4.25.1` |
| v4.26 | 会排班：一流程多定时与 Webhook Secret 轮换 | ✅ 已发布 | 2026-11-24 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v4/v4.26.0-release-notes.md) | 博客 | `v4.26.0` |
| v5.0 | 会兜底：失败补偿、运行快照、治理、门控与 HMAC | ✅ 已发布 | 2026-11-24 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.0.0-release-notes.md) | 博客 | `v5.0.0` |
| v5.0.1 | 兜底修正：补偿重启恢复与运行中心回归修复 | ✅ 已发布 | 2026-11-24 | v5.0 方案 · 总结 | [补丁说明](archive/v5/v5.0.1-release-notes.md) | — | `v5.0.1` |
| v5.1 | 会设防：目录边界、危险动作快照与按运行回滚 | ✅ 已发布 | 2026-11-24 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.1.0-release-notes.md) | 博客 | `v5.1.0` |
| v5.2 | 会隔离：CLI 子代理与 PowerShell 的工具宿主沙箱 | ✅ 已发布 | 2026-11-25 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.2.0-release-notes.md) | 博客 | `v5.2.0` |
| v5.3 | 会记事：受控自由记忆工作区 | ✅ 已发布 | 2026-11-26 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.3.0-release-notes.md) | 博客 | `v5.3.0` |
| v5.4 | 记得准：规则与证据、任务级记忆评测、工作区收口 | ✅ 已发布 | 2026-11-26 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.4.0-release-notes.md) | 博客 | `v5.4.0` |
| v5.5 | 信得过：对话内确认、变更可追溯、T2 扩展与冲突链 | ✅ 已发布 | 2026-11-27 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.5.0-release-notes.md) | 博客 | `v5.5.0` |
| v5.6 | 在身边：在场基线、首启 60 秒、工作态身体化与舒适控制 | 随 v5.7.0 发布 | 2026-11-28 | 选题 · 规格 · 契约 · 任务 · 总结 | [v5.7.0](archive/v5/v5.7.0-release-notes.md) | — | 随 `v5.7.0` |
| v5.7 | 被看见：键入增强 spike、Pet MCP 与 OBS 透明源 | ✅ 已发布 v5.7.0 | 2026-11-28 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.7.0-release-notes.md) | 博客 10 篇 | `v5.7.0` |
| v5.8 | 有自己：自我档案、自传体记忆、心愿、反思与自学习 | ✅ 已发布 v5.8.0 | 2026-11-28 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.8.0-release-notes.md) | 博客 | `v5.8.0` |
| v5.9 | 陪得久：自我导入与迁移、关系写入、策略可解释可编辑、主动发起接系统通知 | ✅ 已发布 v5.9.0 | 2026-11-28 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.9.0-release-notes.md) | 博客 | `v5.9.0` |
| v5.10 | 记得住日子：时间感注入、纪念日管理、纪念日提醒、时间线、每周回顾 | ✅ 已发布 v5.10.0 | 2026-11-28 | 选题 · 规格 · 契约 · 任务 · 总结 | [发行说明](archive/v5/v5.10.0-release-notes.md) | 博客 | `v5.10.0` |
| v5.11 | 她的自我跟着她走：自我数据进备份轨、日期提醒产出后提交 | ✅ 已发布 v5.11.0 | 2026-11-28 | 方案 | [发行说明](archive/v5/v5.11.0-release-notes.md) | 博客 2 篇 | `v5.11.0` |
| v5.12 | 她站在操作者这一层：注入解绑、跨助手近况与按需检索、时间/关系全局化 | ✅ 已发布 v5.12.0 | 2026-11-29 | 方案 | [发行说明](archive/v5/v5.12.0-release-notes.md) | 博客 2 篇 | `v5.12.0` |
| v5.13 | 情绪与关系归她所有：三表改 selfKey、全局关系、备份 schema 10 | ✅ 版本已收口 | 2026-11-29 | 方案 · 规格 · 任务 | [发行说明](archive/v5/v5.13.0-release-notes.md) | 博客 2 篇 | 待打 |
| v5.14 | 检索升级：消息 FTS5 trigram 与 2-gram 混合召回 | ✅ 随 v5.21.0 发布 | 2026-11-29 | 方案 | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | 博客 3 篇 | `v5.21.0` |
| v5.15 | 恢复可解释：形象归属预检与关系面板文案 | ✅ 随 v5.21.0 发布 | 2026-11-29 | 方案 | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | 博客 2 篇 | `v5.21.0` |
| v5.16 | 关系可对照：跨形象关系只读汇总 | ✅ 随 v5.21.0 发布 | 2026-11-29 | 方案 | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | 博客 2 篇 | `v5.21.0` |
| v5.17 | 检索可评测：质量/性能评测与恢复后 FTS 重建回归 | ✅ 随 v5.21.0 发布 | 2026-11-29 | 方案 | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | 博客 2 篇 | `v5.21.0` |
| v5.18 | 翻到的片段可查看：只读检索预览 | ✅ 随 v5.21.0 发布 | 2026-11-29 | 方案 | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | 博客 2 篇 | `v5.21.0` |
| v5.19 | 片段可回到原对话：复用会话深链 | ✅ 随 v5.21.0 发布 | 2026-11-29 | 方案 | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | 博客 1 篇 | `v5.21.0` |
| v5.20 | 精确到那段话：消息级深链与高亮 | ✅ 随 v5.21.0 发布 | 2026-11-29 | 方案 | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | 博客 1 篇 | `v5.21.0` |
| v5.21 | 集成排查：检索并集、FTS 自愈、预览空态与恢复误报修复 | ✅ 已发布 v5.21.0 | 2026-11-29 | 方案 | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | 博客 5 篇 | `v5.21.0` |
| v6.0 | 表演与剧场：动作段落、走位镜头、道具交互、演出类型与每日 AI 剧场 | ✅ 随 v6.1.0 发布 | 2026-12-01 | 方案 · 盘点 · 表演模型 · 每日剧场 · 里程碑 | [v6.1.0](archive/v6/v6.1.0-release-notes.md) | blog/archive/v6/v6.0 4 篇 | 随 `v6.1.0` |
| v6.1 | 能登台的角色：动作自然度、3D 道具、BGM、按类型生成、引擎状态卡与资产收口 | ✅ 已发布 v6.1.0 | 2026-12-01 | 方案 · 根因 · 遗留项 | [v6.1.0](archive/v6/v6.1.0-release-notes.md) | blog/archive/v6/v6.1 4 篇 | `v6.1.0` |
| v6.2 | 演得更真：真实运镜、场景灯光、落点与跨席共桌、观看偏好与衣橱试点 | ✅ 已发布 v6.2.0 | 2026-12-01 | 方案 · 契约 | [v6.2.0](archive/v6/v6.2.0-release-notes.md) | blog/archive/v6/v6.2 4 篇 | `v6.2.0` |
| v6.3 | 她能听你导戏：能力清单、统一指令通道、智能体工具面、导演台、私聊与字幕 | ✅ 已发布 v6.3.0 | 2026-12-02 | 方案 · 验收 | [v6.3.0](archive/v6/v6.3.0-release-notes.md) | blog/archive/v6/v6.3 4 篇 | `v6.3.0` |
| v6.4 | 她能单独住一间：私聊独立窗、多出口语音仲裁、跨窗同步、场戏执行与字幕播放对齐 | ✅ 已发布 v6.4.0 | 2026-12-03 | 方案 · 契约 · 验收 | [v6.4.0](archive/v6/v6.4.0-release-notes.md) | blog/archive/v6/v6.4 4 篇 | `v6.4.0` |
| v6.5 | 她能住下来：私聊窗 ASR、窗口驻留、轻打扰与体验收口 | ✅ 已发布 v6.5.0 | 2026-12-03 | 方案 · 契约 · 验收 | [v6.5.0](archive/v6/v6.5.0-release-notes.md) | blog/archive/v6/v6.5 4 篇 | `v6.5.0` |
| v6.6 | 姿态归位与持物组件化：坐标系归一、持物 grip、姿势巡检与手臂语义收归 motion | ✅ 已发布 v6.6.0 | 2026-12-03 | 方案 · 规格 · 任务 · 巡检 | [v6.6.0](archive/v6/v6.6.0-release-notes.md) | blog/archive/v6/v6.6 4 篇 | `v6.6.0`（本地） |
| v6.7 | 有据可依：参考驱动的动作库补全、预览白名单与动作目录 | ✅ 已发布 v6.9.0（一并收口） | 2026-12-03 | 方案 · 任务 · 参考来源 | [v6.9.0](archive/v6/v6.9.0-release-notes.md) | blog/archive/v6/v6.7 4 篇 | `v6.9.0`（本地） |
| v6.8 | 有张桌子：场景组与课桌，work-focus 自动出现/收起 | ✅ 已发布 v6.9.0（一并收口） | 2026-12-03 | 方案 · 任务 | [v6.9.0](archive/v6/v6.9.0-release-notes.md) | blog/archive/v6/v6.8 4 篇 | `v6.9.0`（本地） |
| v6.9 | 串得起来：presence / 剧本 / 舞台全链路接入场景与行为 | ✅ 已发布 v6.9.0 · 补丁 v6.9.1 / v6.9.2 | 2026-12-03 | 方案 · 任务 | [v6.9.0](archive/v6/v6.9.0-release-notes.md) · [v6.9.1](archive/v6/v6.9.1-release-notes.md) · [v6.9.2](archive/v6/v6.9.2-release-notes.md) | blog/archive/v6/v6.9 4 篇 | `v6.9.0` / `v6.9.1` / `v6.9.2`（本地） |
| v6.10 | 家当齐了：道具 15→28、场景组 4 套与多实例、舞台 scene cue | ✅ 已发布 v6.10.0 | 2026-12-03 | 方案 · 任务 | [v6.10.0](archive/v6/v6.10.0-release-notes.md) | blog/archive/v6/v6.10 4 篇 | `v6.10.0`（本地） |
| v6.11 | 演得有大小：`scale` cue、舞台布局缩放、桌宠模型缩放；补丁舞台行为解锁 | ✅ 已发布 v6.11.0 · 补丁 v6.11.1 | 2026-12-03 | 方案 · 任务 | [v6.11.0](archive/v6/v6.11.0-release-notes.md) · [v6.11.1](archive/v6/v6.11.1-release-notes.md) | blog/archive/v6/v6.11 4 篇 · v6.11.1 2 篇 | `v6.11.0` / `v6.11.1`（本地） |
| v6.12 | 请得来客串：guest1/guest2 席位、客串契约与进退场、严格 actor 映射 | ✅ 已发布 v6.12.0 | 2026-12-03 | 方案 · 任务 | [v6.12.0](archive/v6/v6.12.0-release-notes.md) | blog/archive/v6/v6.12 4 篇 | `v6.12.0`（本地） |
| v6.13 | 串得住演出：演出会话单一写者、内容注册表与统一校验、生成器原语派生、观测面板 | ✅ 随 v6.16.0 发布 | 2026-12-04 | 方案 · 任务 · 所有权 · M2 规格 | [v6.13.0](archive/v6/v6.13.0-release-notes.md) | blog/archive/v6/v6.13 4 篇 | `v6.16.0` |
| v6.14 | 收得住尾：单一写入口、内容体检面板、五人构图 E2E、客串声线/Live2D 降级 | ✅ 随 v6.16.0 发布 | 2026-12-04 | 方案 · 任务 · 真机清单 | [v6.14.0](archive/v6/v6.14.0-release-notes.md) | blog/archive/v6/v6.14 4 篇 | `v6.16.0` |
| v6.15 | 看得懂演出：会话快照只读回放、内容包管理、客串卡编辑器、生成质量报告 | ✅ 已随 v6.16.0 发布 | 2026-12-04 | 方案 · 任务 · 契约 | [v6.15.0](archive/v6/v6.15.0-release-notes.md) | blog/archive/v6/v6.15 4 篇 | `v6.16.0` |
| v6.16 | 会排戏：导演轨道、多幕演出、编排评分与提示词目录派生 | ✅ 已发布 v6.16.0 | 2026-12-04 | 方案 · 任务 · 契约 | [v6.16.0](archive/v6/v6.16.0-release-notes.md) | blog/archive/v6/v6.16 4 篇 | `v6.16.0` |
| v6.17 | 看得清道具：`prop:<id>` 镜头目标三时点闭环、按持有/落点席位特写 | ✅ 随 v6.18.0 发布 | 2026-12-06 | 方案 · 任务 | 并入 [v6.18.0](archive/v6/v6.18.0-release-notes.md) | — | `v6.18.0` |
| v6.18 | 自然一点：表情/口型过渡、道具锚点、REST 防污染、发言者独立与窗口代际 | ✅ 已发布 v6.18.0 | 2026-12-06 | 方案 · 任务 · 复盘 | [v6.18.0](archive/v6/v6.18.0-release-notes.md) | blog/archive/v6/v6.18 4 篇 | `v6.18.0` |
| v6.19 | 同台参与：舞台会议命令与 FIFO、turn 级停止、逐角色 TTS/口型、双端校准与幂等续发 | ✅ 已发布 v6.19.0 | 2026-12-08 | 方案 · 任务 | [v6.19.0](archive/v6/v6.19.0-release-notes.md) | blog/archive/v6/v6.19 7 篇 | `v6.19.0` |
| v6.20 | 记得同场：分层记忆投影、会后候选确认、成员授权、来源与纠正/遗忘 | ✅ 随 v6.21.0 发布 | 2026-12-08 | 方案 · 任务 | [草稿](archive/v6/v6.20.0-release-notes.md) | blog/archive/v6/v6.20 10 篇 | 随 `v6.21.0` |
| v6.21 | 故事线底座与 v6.20 会议记忆统一收尾：稳定事件、旧剧情迁移、授权年表、线索、遗忘与备份 12 | ✅ 已发布 v6.21.0；Windows 安装包与说明已上传，GitHub Release 仍为 draft（2026-12-09 核对） | 2026-12-08 | 方案 · 任务 | [v6.21.0](archive/v6/v6.21.0-release-notes.md) | blog/archive/v6/v6.21 10 篇 | `v6.21.0` |
| v7.0 | 共同故事线：周度回顾草案、来源失效与单聊只读回忆 | ✅ 已发布 v7.0.0；GitHub 正式 Release 已发布 | 2026-12-09 | 方案 · 任务 | [v7.0.0](./archive/v7/v7.0.0-release-notes.md) | blog/v7.0 10 篇 | `v7.0.0` |
| v7.1 | 会议故事回忆：独立开关、可信发言人、单次只读工具与来源追溯 | ✅ v7.1.0 已合入 `main` 并打私库 tag；GitHub 未发布；schema 71、备份 14 | 2026-12-11 | 方案 · 证据 | [发行说明](./scheduled/v7.1.0-meeting-story-recall.md) | 本轮不做公开博客 | `v7.1.0`（仅私库） |
| v7.2 | 会议可靠性与性能体验：持久幂等、重启对账、SSE 恢复、生产性能基线与设置懒挂载 | ✅ v7.2.0 已合入 `main` 并打私库 tag；GitHub 未发布；schema 72、备份 14；仅单 Web 实例 | 2026-12-11 | 方案 · 证据 · Review | [发行说明](./scheduled/v7.2.0-meeting-reliability-performance.md) | 本轮不做公开博客 | `v7.2.0`（仅私库） |
| v7.3 | 会议级统一知识库与只读工具包垂直试点 | ✅ v7.3.0 已合入 `main` 并打私库 tag；GitHub 未发布；pass-with-notes；schema 73、备份 15 | 2026-12-11 | 方案 · 规格 · 任务 · [候选 15](./scheduled/v7.3-15-assistant-meeting-capability-matrix.md) | [发行说明](./scheduled/v7.3.0-meeting-knowledge-tools.md) | — | `v7.3.0`（仅私库） |
| v7.4 | 角色待机自然度：非周期微动、头眼/眨眼与语音调度 | ✅ 2026-12-16 收尾：Task 1–7 completed（带 blocked/限制）；AC-6 按用户现有口径 after 4/5/5；补 SPA 切会/延迟量化/全量门禁 21 条 exit 0，证据与 R5 复核入仓；保留 30s listening、独立 stage 窗、真实第三方 TTS/多人、无 lookAt 真机、全部 observer/GPU 内存等 blocked；随 v7.10.0 同车发布 | 2026-12-16 | 方案 · 规格 · 任务 · Review | — | — | 随 `v7.10.0` |
| v7.5 | 舞台 locomotion M0：位移与脚底接触测量 | ✅ 2026-12-16 收尾：M0 Task 1–4 completed、阈值冻结、素材矩阵与 no-go 结论收口；M1 保持 no-go/blocked（无合格 start/loop/stop/turn、Shapeweld 仅本地候选）；证据与 R1 复核入仓；随 v7.10.0 同车发布 | 2026-12-16 | 规格 · 任务 · Review · [来源方案](./scheduled/v7.5-17-stage-locomotion.md) | — | — | 随 `v7.10.0` |
| v7.6 | Windows 桌宠窗口漫游 | ⏸ 原决策门未通过、暂不实现；桌面漫步需求已明确，后续从 v7.7 拆分推进，v7.6 保留历史编号 | — | 决策记录 · [来源方案](./scheduled/v7.6-18-desktop-pet-roaming.md) | — | — | — |
| v7.7 | 360° 空间注意力与坐标底座 | ✅ 2026-12-16 收尾：Task 1A–6 completed，第 2 轮独立 Review 有条件通过并关闭 5 项放行条件（Task 2/5 保留 blocked 环境项）；随 v7.10.0 同车发布 | 2026-12-16 | 方案 · Review | — | — | 随 `v7.10.0` |
| v7.8 | 程序化步态判伪与底部短距漫游 | ✅ 2026-12-17 收尾：Task 1–7 completed（带 blocked/未覆盖环境项，Task 3 Round 2 单渲染通道 go）；随 v7.10.0 同车发布 | 2026-12-17 | 方案 | — | — | 随 `v7.10.0` |
| v7.9 | 低频只读观察、目标接近与指示 | ✅ 2026-12-20 收口（窄切片）：Task 1/2/3/4/5/6/7 全部 completed（Task 3 于 2026-12-20 用户授权后完成可选外部只读适配器，Tools3000 v1.7.8/Windows-MCP 0.8.5 隔离安装、真实外连 10 PASS/1 UNCOVERED、默认 disabled；task3-evidence）；Task 5 四份矩阵 12/17/10/9 PASS + T5-5 独立复核 PASS；Task 6 T6-1~T6-4 真机 18/18、16 PASS/1 UNCOVERED（game 外部源边界）、14/14、10/10 视觉包 + AC-7 用户评审通过（5/5/4/4、否决项 0）+ T6-5 独立复核 PASS；Task 7 最终 HEAD `be414204e` 四份矩阵 12/17/10/9 PASS、0 FAIL + TR-7.3 边界测试 + T7-5 独立复核 PASS 无 P0/P1（task7-evidence.md）；残余边界（UAC 真机/非 WPF 虚拟化/用户既有窗口·文件/桌面文件图标/外部 provider 真实非空搜索结果（索引未就绪 UNCOVERED）/game 外部源/用户个人录屏/自动候选转换/定时截图云端未实现）已登记，不宣称全量桌面识别；不自动单独发版/tag（是否单独发版待用户另行决策），v7.10.0 既成事实不变 | 2026-12-20 | 方案 · 收口计划 | — | — | 随 `v7.10.0`（部分） |
| v7.10 | 目标级授权的桌面任务执行 | ✅ v7.10.0 已合入 `main` 并打私库 tag；GitHub 未发布；Task 0–7 completed（Task 6 于 2026-12-20 用户授权后可选收口，默认 disabled、不新增 tag/发布）、独立 Review PASS（P2 全关闭，AC-7 4/5）；schema 74、备份 15 | 2026-12-20 | 方案 · 规格 · 任务 · Review | [发行说明](./scheduled/v7.10.0-targeted-desktop-tasks.md) | blog/v7.10 4 篇 | `v7.10.0`（仅私库） |
| v7.11 | 窗口边缘栖居与空间转场 | ✅ `v7.11.0` 已合入 `main` 并打私库 tag（2026-12-21）；GitHub 未发布；Task 1–5 completed，受限范围正式启用 `go`（仅显式拖拽置顶窗口视觉附着，默认关闭/无自主寻窗）；30 分钟长稳 + 100 次附着/脱离满足冻结预算，VRM0/VRM1 视觉 4/5；保留 blocked/不支持边界；Windows 安装包已本地构建（未签名）并归档 `builds/archive/v7.11.0` | 2026-12-21 | 方案 · Task 5 验收与决策 | [v7.11.0](./scheduled/v7.11.0-window-edge-perching.md) | blog/v7.11 4 篇 | `v7.11.0`（仅私库） |
| v7.12 | 她的生活：桌宠交互网关与人生叙事 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-21 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.12 4 篇 | — |
| v7.13 | 她的日常：口语化表达、漫步与点击修正、约束扩容与角色声音卡 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-21 | 方案 · 规格 · 任务 · 约束清单 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.13 4 篇 | — |
| v7.14 | 零配置傻瓜包：给配置做减法，让功能开箱即用 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-21 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.14 4 篇 | — |
| v7.15 | 找得到：文档知识索引 v1 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-22 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.15 4 篇 | — |
| v7.16 | 守得住：知识索引门禁与文档生命周期 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-22 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.16 4 篇 | — |
| v7.17 | 减得轻：仓库健康、缓存与上下文预算 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-22 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.17 4 篇 | — |
| v7.18 | 验得快：验证分层与热点文件治理 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-22 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.18 4 篇 | — |
| v7.19 | 清门禁：修复存量 MSW 与模式门禁失败 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-22 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.19 4 篇 | — |
| v7.20 | 归位：docs/plan 归档收敛与文档链接门禁 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-22 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.20 4 篇 | — |
| v7.21 | 瘦身：roadmap 入口拆分与根目录卫生 | ✅ 随 v7.21.0 合并发布（2026-12-22） | 2026-12-22 | 方案 · 规格 · 任务 | [v7.21.0](./scheduled/v7.21.0-merged-release.md) | blog/v7.21 4 篇 | — |
| v7.22 | 补票与轻装：验收补证、长文件清零与桌宠尺寸/窗口修复 | ✅ 已发布 `v7.22.0`（2026-12-23）：验收 blocked 总表 + 桌宠五档尺寸 + 320×480 窗口 + 长文件 310→0 清零 + 4 例既有失败收口；全量单测 17/17、`pnpm check` exit 0；未推 GitHub/未构建安装包 | 2026-12-23 | 方案 · 规格 · 任务 · 台账 | [v7.22.0](./scheduled/v7.22.0-acceptance-debt-and-pet-sizing.md) | blog/v7.22 5 篇 | `v7.22.0`（仅私库） |
| v7.63 | WBFM Ops 自动化治理与真实 Ops MCP 端点：让外部客户端也走同一指挥面 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；Ops 注册表扩至 32 读 40 写（新增 trigger.list/set-enabled、script.list/set-enabled、flow.describe、opsmcp.status、recipe.assistant-setup/reminder）；新增 `POST /api/ops/mcp` JSON-RPC 端点（默认关闭，环回+Bearer+客户端白名单+限流，复用 invokeOpsMcpTool 与统一令牌/审计）；无 schema 迁移；三连版本开发完成 | 2026-12-27 | [v7.63 方案](../plan/v7.63/README.md) · [来源候选](./scheduled/v7.63-55-ops-automation-mcp.md) | — | — | — |
| v7.67 | 桌宠桌面深度交互：主动观察、场景理解与受控回应 | 🚧 M0–M5 已完成（2026-12-28；M5 真机项 UNCOVERED 如实登记）：shared 场景摘要 strict schema/间隔归一/指纹/本地-云端分类/白名单裁剪/回应门控与云端双锁；设置页真实面板、首次授权弹窗、模型/权限/脱敏审计状态、观察中轻指示；desktop 观察运行时（context/scheduler/capture/audit/runtime/bridge、内存遮罩、失败退避、暂停丢弃、observing/stop、场景事件、onPetClosed、单飞互斥、invalidateScene、全屏边界修正）、渲染层 `/pet` 武装与 responder 去重；core 观察专用本地优先视觉解析/严格解析/metadata-UIA 兜底/云端零请求/watchdog 超时；内部环回分析通道 `/api/internal/v1/observation/analyze` 与短 TTL store 清理端点；M3 单次入口（右键/设置/对话“看看我屏幕”）→ 内存采集→摘要→短气泡、web 短 TTL 场景 store 与对话追问 `observationBlock`；M4 深度回应计划（轻注意/高亮标签/roaming 接近/原地轻表情/短气泡/`observation-followup` 只读提案卡）与 web/desktop/core 写隔离断言；M5 独立只读复核修复 8 项、隐私/性能自动化验收、bug-registry B-201–B-205、PASS/UNCOVERED 矩阵；默认 300 秒；写操作仍走 v7.10 授权 | 2026-12-28 | [v7.67 方案](../plan/v7.67/README.md) · [来源候选](./scheduled/v7.67-56-desktop-deep-interaction.md) | — | — | — |
| v7.68 | 桌宠观察事件队列：不抢占的优先级调度与稀有高价值回应 | ✅ 已实现待发布（2026-12-28）：M0–M3 完成；shared 队列契约（user_once > high > normal、队列上限 8、high 30 秒间隔、同指纹去重/过期/审计 token）；web responder 队列状态机（同指纹 10 分钟出队丢弃、全局 5 分钟仅暂缓 normal、high 不被普通冷却吞掉、硬门禁清队不补播/软门禁暂缓、内存脱敏审计环）；hook 定时器/暂停/清除/卸载清理与 cleared/null 语义；pet-stage 单展示槽（气泡 6s/高亮 8s/观察提案卡 16s 或关闭）、硬/软门禁拆分、user_once 替换观察自身旧展示；自动化/注入测试 PASS、真机矩阵 UNCOVERED 如实登记 | 2026-12-28 | [v7.68 方案](../plan/v7.68/README.md) · [来源候选](./scheduled/v7.68-57-observation-event-queue.md) | — | — | — |
| v7.69 | 稳定性与 Bug Bash：体系化排查、清单工具与跨层修复 | ✅ M0–M2 已完成（2026-12-28，已提交推送私有远端）：7 视角 runbook + 只读 `bughunt:inventory` + 单测；承接 B-222–B-228，修复 B-229 对话单次观察设置快照、B-230 sandbox host 单飞/HostAccess 复用撤销 ACL/退出代际；`pnpm check` exit 0；不改 schema/依赖/采集视觉授权 | 2026-12-28 | [v7.69 方案](../plan/v7.69/README.md) · [Runbook](../runbooks/bug-hunt.md) · [来源候选](./scheduled/v7.69-58-bug-hunt-stability.md) | — | — | — |
| v7.62 | WBFM Ops 桌宠自操控与记忆：让桌宠自己说话、换装、整舞台、理记忆 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；Ops 注册表扩至 28 读 36 写（新增 pet.status/capabilities/say/act/stop/comfort、background.list/set、stage.scenes/set-preferences、vrm.list/activate、voice.profiles、memory.stats/consolidate、self.status/desires/update-profile；表演经桌宠桥，外观/记忆/自我复用既有服务与预览-确认-审计协议）；无 schema 迁移 | 2026-12-27 | [v7.62 方案](../plan/v7.62/README.md) · [来源候选](./scheduled/v7.62-54-ops-pet-self-control.md) | — | — | — |
| v7.61 | WBFM Ops 日常代办：日程、助手、文档、会话与桌宠偏好纳入指挥 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；Ops 注册表扩至 19 读 27 写（新增日程增改启停删、助手新建/排序/扩展调参、知识库更新与文档重建删除、会话列表/搜索/改名/归属项目/归档、任务急停、桌宠陪伴/勿扰/漫游/隐私与提示音/记忆偏好、MCP 工具/技能详情/工作流运行查询；复用既有服务与预览-确认-审计协议）；无 schema 迁移 | 2026-12-27 | [v7.61 方案](../plan/v7.61/README.md) · [来源候选](./scheduled/v7.61-53-ops-daily-automation.md) | — | — | — |
| v7.60 | WBFM Ops 配置能力扩展与确认弹框排版修复 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；确认弹框手势提示独立成行 + 按钮行换行 + 长参数限高滚动；Ops 注册表扩至 13 读 11 写（新增 `config.describe`、`config.set-voice`、`config.set-app`、`mcp.set-server-enabled`、`skill.set-enabled`，复用 settings/voice/MCP/技能服务与预览-确认-审计协议）；MCP manifest 自动覆盖新命令；无 schema 迁移 | 2026-12-27 | [v7.60 方案](../plan/v7.60/README.md) · [来源候选](./scheduled/v7.60-52-ops-config-expansion-confirm-layout.md) | — | — | — |
| v7.59 | 页面版桌宠指挥模式入口与引导：一处入口直达配置代办 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；侧栏展开底部/收起图标条「桌宠指挥模式」入口（复用最近未归档 ops 会话，缺失则创建）+ 指挥模式专属空态引导（写入确认提示 + 3 条示例只填不发）+ 顶栏标识更新为「配置代办（写入先预览确认）」+ `opsMode` zh/en i18n；无后端改动 / 无 schema 迁移；定向测试与浏览器冒烟通过 | 2026-12-27 | [v7.59 方案](../plan/v7.59/README.md) · [来源候选](./scheduled/v7.59-51-ops-web-entry-guide.md) | — | — | — |
| v7.58 | WBFM Ops 配置、复合场景与 MCP 外显：一处对话办完整件事 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；shared `OPS_CONFIG_COMMANDS`（`config.set-global-defaults` 全局默认+有效能力前后差异、`recipe.project-setup` 原子步骤与失败续作、`audit.list` 审计摘要）+ core `ops/commands` 与 MCP 薄适配（manifest 生成、`ops-mcp.allowedClients` 授权、同一运行时/令牌/审计 `source=mcp:<client>`）；无 schema 迁移；三连版本开发完成 | 2026-12-27 | [v7.58 方案](../plan/v7.58/README.md) · [来源候选](./scheduled/v7.58-50-wbfm-ops-config-composite.md) | — | — | — |
| v7.57 | WBFM Ops 安全写入与确认卡：高频操作、预览确认与可撤销 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；wbfm_preview/execute 预览→确认→执行协议（一次性令牌绑定参数哈希/会话/TTL）+ 首批写命令 project.create/update、assistant.update、knowledge.create、task.cancel + 幂等/提示注入防护与审计 | 2026-12-27 | [v7.57 方案](../plan/v7.57/README.md) · [来源候选](./scheduled/v7.57-49-wbfm-ops-safe-write.md) | — | — | — |
| v7.56 | WBFM Ops 控制面地基与桌宠指挥模式：命令注册表与只读诊断 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；shared `@wbfm/shared/ops` 11 条只读命令注册表 + core ops 只读引擎/审计 + 3 个稳定工具 `wbfm_help/describe/explain` + 会话类型 `ops` 指挥模式（窄语境/不继承工作能力） | 2026-12-27 | [v7.56 方案](../plan/v7.56/README.md) · [来源候选](./scheduled/v7.56-48-wbfm-ops-control-plane.md) | — | — | — |
| v7.55 | 绑定生命周期与引用完整性：全局默认清理、删除清理、悬空策略与备份恢复归一 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；core `lifecycle` 统一清理入口（知识库/助手/技能/MCP 删除同事务清理 + 幂等 repair）+ 项目/工作流写入硬校验 + 备份恢复归一（项目/设置/会议 grant）；无 schema 迁移；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.55 方案](../plan/v7.55/README.md) · [来源候选](./scheduled/v7.55-47-binding-lifecycle-convergence.md) | — | — | — |
| v7.54 | 多语境契约与任务/工作流接线：会话类型矩阵、任务能力与模型口径 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；shared `context-matrix` 冻结五类会话契约 + 任务继承有效知识库/检索/会话模型覆盖/项目约定（`workspacePath` 仍显式）+ 协作规划/父快照同源 + 会议/桌宠隔离测试；无 schema 迁移；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.54 方案](../plan/v7.54/README.md) · [来源候选](./scheduled/v7.54-46-multi-context-contract.md) | — | — | — |
| v7.53 | 能力作用域与有效能力视图：全局默认、收紧组合与可解释生效 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；shared `capability-scope` 有效能力视图（三态兼容、项目只收紧、原因码、`knowledge_search` 派生、指纹 v2）+ settings KV 全局默认能力/助手三态/项目收紧 + core 运行时/任务/协作同源 + Web 顶栏有效技能工具数与拦截原因；无 schema 迁移；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.53 方案](../plan/v7.53/README.md) · [来源候选](./scheduled/v7.53-45-capability-scope-effective-view.md) | — | — | — |
| v7.52 | 有效语境与全局默认层：单一解析、显式继承与桌宠投影前移 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；shared 单一有效语境解析（项目优先并集、来源标记、inherit/selected/none）+ 全局默认知识库 settings KV + 桌宠投影前移至意图/检索前 + Web 顶栏/上下文条/项目概览同源；无 schema 迁移；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.52 方案](../plan/v7.52/README.md) · [来源候选](./scheduled/v7.52-44-effective-context-convergence.md) | — | — | — |
| v7.51 | 发布收口：v7.35–v7.50 合并发行说明与版本矩阵 | 📝 文档收口完成（2026-12-27）：合并发行说明、版本矩阵与索引登记；schema 76 / 备份 16；版本号同步 / tag / GitHub 重放 / 安装包待执行 | 2026-12-27 | [v7.51 计划](../plan/v7.51/README.md) | [v7.51.0 发行说明](./v7.51.0-release-notes.md) · [版本矩阵](./v7.51.0-version-matrix.md) | — | 待打 `v7.51.0` |
| v7.35 | 整改重构优化：门禁补盲、去冗余、白名单治理与首批破环 | ✅ 已完成待发布（2026-12-26 收口 M0–M5）：门禁补盲 / 去冗余 / 红线与白名单 / pet-manager 首阶段（决策门分阶段）/ 破环 7→3 与目录 31→29 / 危险模式 71→0；不改产品行为 | — | [v7.35 计划](../plan/v7.35/README.md) · [来源候选](./scheduled/v7.35-26-code-redundancy-and-structure-cleanup.md) | — | — | — |
| v7.36 | 任务可信：证据式任务完成判定 + 能力随会话绑定（候选 21、22 均已实现）；v7.35 遗留 P1 已交付 | ✅ 21、22 已实现待发布（2026-12-26，`pnpm check` 与 core/shared/web 单测通过；22 覆盖能力视图/单聊同源/任务冻结指纹/协作子集/会议 golden）；死代码报告与 `scripts/README.md` 已交付 | 2026-12-26 | [v7.36-21 方案](../plan/v7.36/README.md) · [候选 21](./scheduled/v7.36-21-evidence-based-completion.md) · [v7.36-22 方案](../plan/v7.36/capability-binding/README.md) · [候选 22](./scheduled/v7.36-22-session-capability-binding.md) · [死代码报告](../plan/v7.36/dead-exports-report.md) | — | — | — |
| v7.37 | 任务在手：统一任务控制意图、进行中进度块与角色任务所有权 | ✅ 已实现待发布（2026-12-26）：候选 23 + 24 + 25 合并交付；五动作控制意图/幂等/归属/取消确认/审计 + 运行中 steer 与证据边界 + 只读进度摘要与按需注入 + 所有权契约/切换提示；`pnpm check`、core 546/2985、shared 135/1006、web 648/3268、`test:scripts` 211/211 通过 | 2026-12-26 | [v7.37 方案](../plan/v7.37/README.md) · [候选 23](./scheduled/v7.37-23-unified-task-control-intents.md) · [候选 24](./scheduled/v7.37-24-active-run-progress-block.md) · [候选 25](./scheduled/v7.37-25-persona-task-ownership.md) | — | — | — |
| v7.38 | 近处设防：审批手势绑定、回环与窗口边界、隔离网页加固 | ✅ 已实现待发布（2026-12-26）：候选 27 + 28 + 29 合并交付；允许类审批按钮真实指针手势绑定 + 令牌常量时间/query 限 GET+HEAD + 全局安全响应头 + 四窗同源导航守卫 + 隔离网页凭据 URL 拒绝/敏感字段遮罩与拒写/动作前 URL 复核；`pnpm check` exit 0；shared 135/1006、core 546/2986、web 650/3277、desktop 130/731 通过 | 2026-12-26 | [v7.38 方案](../plan/v7.38/README.md) · [候选 27](./scheduled/v7.38-27-approval-gesture-binding.md) · [候选 28](./scheduled/v7.38-28-loopback-and-window-boundary.md) · [候选 29](./scheduled/v7.38-29-isolated-browser-hardening.md) | — | — | — |
| v7.50 | 工作目录 V4：顶层文本文件只读预览 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；项目概览顶层条目仅对受支持文本文件（≤128KB）显示「预览」，点击后经 `GET /api/projects/[id]/working-directory/preview?name=...` 只读展示 UTF-8 内容；服务端拒绝路径分隔符 / 子路径 / 符号链接 / 目录 / 二进制 / 超限，文件级失败返回 available=false + code；不递归、不修改文件、不写库、不授权；无迁移 / 无 schema / 无备份变更；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.50 方案](../plan/v7.50/README.md) · [来源候选](./scheduled/v7.50-43-working-directory-file-preview.md) | — | — | — |
| v7.49 | 工作目录 V3：显式勾选导入知识库 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；项目概览目录条目可逐文件显式勾选顶层普通文件（受支持文档类型、1B–20MB、单批 ≤10），选择项目已绑定知识库后经 `POST /api/projects/[id]/working-directory/import` 导入，逐项返回已入队 / 失败原因；服务端拒绝路径分隔符 / 符号链接 / 目录 / 未绑定知识库，不自动扫描不递归不授权，复用现有文档登记与后台摄入；无迁移 / 无 schema / 无备份变更；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.49 方案](../plan/v7.49/README.md) · [来源候选](./scheduled/v7.49-42-working-directory-knowledge-import.md) | — | — | — |
| v7.48 | 热点清零：5 个 260+ 预警文件行为保持拆分 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；按 hotspot-file-splitting 模式 C 拆分 projects.test / task-start-form / chat-orchestrator / 编排器测试 / tool-runtime，新文件放 `chat/turns`、`__tests__/fixtures`、`tools/catalog` 以守目录预算；行为与测试断言零改；`check-file-lines` 预警 5→0；无迁移 / 无 API / 无 i18n / 无依赖；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.48 方案](../plan/v7.48/README.md) · [来源候选](./scheduled/v7.48-41-hotspot-file-splitting.md) | — | — | — |
| v7.47 | 批量项目建议：未分组会话只读建议清单 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；未分组分组头「AI 批量建议」只读分析最近 8 条未分组工作会话（标题 / 摘要 / 最近 3 条消息，严格裁剪），每条的 existing/new/none 逐条展示；仅逐条显式「归入此项目」/「新建并归入」才写，成功后移除，无全部采纳 / 自动归类；新增只读 `POST /api/conversations/suggest-project-batch`；无迁移；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.47 方案](../plan/v7.47/README.md) · [来源候选](./scheduled/v7.47-40-batch-project-suggestions.md) | — | — | — |
| v7.46 | 工作目录 V2：只读顶层条目预览 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；项目概览「查看目录条目」显式展开，只读展示顶层条目名称 / 类型 / 大小（上限 100、超出标记截断），不递归 / 不读文件内容 / 不跟随符号链接 / 不索引 / 不授权；新增只读 `GET /api/projects/[id]/working-directory/entries`；无迁移 / 无写接口；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.46 方案](../plan/v7.46/README.md) · [来源候选](./scheduled/v7.46-39-working-directory-preview.md) | — | — | — |
| v7.45 | 项目概览：只读工作台与上下文聚合 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；项目菜单只读概览（描述 / 约定 / 默认助手 / 知识库 / 工作目录可用性 / 最近 5 条会话），会话跳转与编辑切换；无迁移 / 无新 API / 无写请求；project i18n 拆分为 zh/en 消除 260 行预警；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.45 方案](../plan/v7.45/README.md) · [来源候选](./scheduled/v7.45-38-project-overview.md) | — | — | — |
| v7.44 | 项目模板：内置预设与新建表单预填 | ✅ 已实现待发布（2026-12-27）：M0–M1 完成；新建项目弹窗 4 个内置只读模板预填名称 / 图标 / 描述 / 项目约定（仍可修改）；编辑态不显示；默认助手 / 知识库 / 目录不变；无迁移 / 无新 API / 不授权；全量测试与 `pnpm check` 通过 | 2026-12-27 | [v7.44 方案](../plan/v7.44/README.md) · [来源候选](./scheduled/v7.44-37-project-templates.md) | — | — | — |
| v7.43 | 项目智能归类：AI 只读建议与显式采纳 | ✅ 已实现待发布（2026-12-27）：M0–M3 完成；未分组工作会话行显式触发 AI 只读建议（existing/new/none，白名单 + 阈值归一），`SuggestProjectDialog` 显式采纳 / 新建并归入；不自动写归属、不落库、无迁移、不新增依赖；全量测试 10 包通过、`pnpm check` exit 0 | 2026-12-27 | [v7.43 方案](../plan/v7.43/README.md) · [来源候选](./scheduled/v7.43-36-project-ai-suggestion.md) | — | — | — |
| v7.42 | 项目工作目录绑定：显式绑定、上下文可见与零授权边界 | ✅ 已实现待发布（2026-12-26）：M0–M3 完成；迁移 v076 `projects.working_directory`、服务端复用 `resolveWorkspacePath` + 敏感目录拒绝、项目弹窗 / 头部上下文条 / 提示词块、目录可用性 stat 与头部不可用提示、任务启动表单显式引用项目目录、不接工具门控 / 不扫描索引 / 备份不导出（schema 76 / 备份 16）；全量测试与 `pnpm check` 通过 | 2026-12-26 | [v7.42 方案](../plan/v7.42/README.md) · [来源候选](./scheduled/v7.42-35-project-working-directory.md) | — | — | — |
| v7.41 | 项目成册·深化：侧栏运行态与交互、历史会话归入项目、全局搜索按项目筛选 | ✅ 已实现待发布（2026-12-26）：M0–M3 完成；状态点复用工作信号 + 会话拖拽 / 项目与最近视图 / 侧栏快捷键 + 历史未分组会话显式批量归入 + 全局搜索按项目过滤与分组（不建新索引） | 2026-12-26 | [v7.41 方案](../plan/v7.41/README.md) · [来源候选](./scheduled/v7.41-34-project-workspace-deepening.md) | — | — | — |
| v7.40 | 项目成册：项目实体、会话归属与项目化对话布局（方案 A） | ✅ 已实现待发布（2026-12-26）：M0–M4 完成；`Project` 实体 + `Conversation.projectId / pinned / archivedAt`、项目分组侧栏与搜索 / 移动 / 置顶 / 归档、项目知识库并集与项目指令注入、未分组兼容、备份 schema 16（`projects.json`）与旧备份兼容；保留模块导航，不做方案 B | 2026-12-26 | [v7.40 方案](../plan/v7.40/README.md) · [来源候选](./scheduled/v7.40-33-project-workspace-layout.md) | — | — | — |
| v7.34 | 动作生产体系与桌宠能力 | ✅ 已发布 `v7.34.0`（2026-12-24）：46 条内置 VRMA（BOOTH 36 + 自创 10）、7 个动作配方、场戏/行为调用与点击池 26 条内置候选；`test:scripts` 201/201、`pnpm check` exit 0；GitHub 公开副本重放并打 tag（无 Release） | 2026-12-24 | 方案 · 规格 · 任务 · 证据 | [v7.34.0](./v7.34.0-release-notes.md) | blog/v7.34 4 篇 | `v7.34.0`（私库 + 公开副本） |
| v7.33 | 桌宠场戏与行为调用链路 | ✅ 已补齐，待真机长跑与人工多视角评审（2026-12-24）：`pet_perform` 支持 `sceneId` 播放场戏；动态能力清单重算 scenes，10 条 `vrma:*` 彩蛋场戏进入（动态 28 场戏 / 90 动作）；12 个 behavior cue 映射为 motion/pose；工具描述修正 40 步/120s 与 `vrma:` 前缀 | 2026-12-24 | 方案 · 规格 · 任务 · 证据 | — | — | — |
| v7.32 | 高频动作内置 | ✅ 3 条高频动作已内置 preview/story，待真机长跑与人工多视角评审（2026-12-24）：nuzzle/sit-down/stand-up 烘焙进 `public/motions/original/`，追加 `builtin/original.ts` 与许可/目录/测试；自创内置 7 → 10、内置总数 43 → 46；不进 idlePool | 2026-12-24 | 方案 · 规格 · 任务 · 证据 | — | — | — |
| v7.31 | 剩余缺口动作内置 | ✅ 3 条自创动作已内置 preview/story，待真机长跑与人工多视角评审（2026-12-24）：tremble/ok/count-fingers 烘焙进 `public/motions/original/`，追加 `builtin/original.ts` 与许可/目录/测试；自创内置 4 → 7、内置总数 40 → 43；不进 idlePool | 2026-12-24 | 方案 · 规格 · 任务 · 证据 | — | — | — |
| v7.30 | 剩余缺口补齐 | ✅ 剩余缺口已生产 + 彩蛋触发已接入，v7.31 已内置（2026-12-24）：生产 `self.emotion.tremble`、`self.gesture.ok`、`self.gesture.count-fingers`（源 JSON 预览态）；新增 `tremble-fear`/`finger-gesture` recipe；3 条彩蛋场景挂 double/body-longpress | 2026-12-24 | 方案 · 规格 · 任务 · 证据 | — | — | — |
| v7.29 | 高频动作扩批与低频彩蛋触发 | ✅ 高频动作已生产 + 彩蛋触发已接入，待内置评审与真机长跑（2026-12-24）：hips 位移烘焙与分析指标；sit-down/stand-up/nuzzle 高频动作；7 条低频 BOOTH 候选挂 double/longpress 彩蛋场景 | 2026-12-24 | 方案 · 规格 · 任务 · 证据 | — | — | — |
| v7.28 | 缺口表 CC0 候选动作内置 | ✅ 7 条已内置 preview/story，待真机长跑与人工多视角评审（2026-12-23）：BOOTH 9262554/6412084 的 7 条 CC0 候选复制到 `public/motions/booth/`，新增 round3 内置记录与许可/目录/测试；BOOTH 29 → 36、内置总数 40 | 2026-12-23 | 方案 · 规格 · 任务 · 证据 | — | — | — |
| v7.27 | 自创动作内置 | ✅ 4 个自创动作已内置 preview/story，待真机长跑与人工多视角评审（2026-12-23）：beckon/please/stop-no/dejected 烘焙进 `public/motions/original/`，新增 `builtin-original.ts` 与许可/目录接入；不进 idlePool | 2026-12-23 | 方案 · 规格 · 任务 · 校准记录 | — | — | — |
| v7.26 | 动作批量生产与预览工作台固化 | ✅ 批量扩批已完成，待真机/内置评审与发版决定（2026-12-23）：预览工作台固化进仓库（自动发现动作+双 rig 报告摘要），扩批 `self.gesture.stop-no` 与 `self.emotion.dejected` + `dejected-posture` recipe；未内置、不改运行时 | 2026-12-23 | 方案 · 规格 · 任务 · 校准记录 | — | — | — |
| v7.25 | 批量动作生产试点 | ✅ 批量试点已完成，待真机/内置评审与发版决定（2026-12-23）：生产 `self.gesture.beckon` 与 `self.gesture.please`，语义/双 rig/预览闭环 + 动作原型经验库（recipes）；未内置、不改运行时 | 2026-12-23 | 方案 · 规格 · 任务 · 校准记录 | — | — | — |
| v7.24 | 动作语义约束与鼓掌试点验证 | ✅ 语义约束工具链与鼓掌试点已完成，待决定是否发版（2026-12-23）：语义字段 + VRMA 表情轨道 + 掌心相向/接触高度/表情/周期探针 + 修复 `pilot-clap`（双 rig 语义通过、旧版负例判伪）；默认 report-only，不批量生产 | 2026-12-23 | 方案 · 规格 · 任务 | — | — | — |
| v7.23 | 动作约束体系统一与离线校验 | ✅ 工具链已完成，待决定是否发版（2026-12-23）：唯一 `joint-limits.json` v0.2 + loader + VRMA 双 rig 几何分析报告 + 校准集 + `expectations` 流程接线；默认 report-only | 2026-12-23 | 方案 · 规格 · 任务 | — | — | — |

## 已发布记录

- v0–v6 已发布记录全文（按版本倒序）见 [archive/released-history.md](./archive/released-history.md)（v7.21 拆分，原文保留）。最近一条：v6.12.0「请得来客串」（[发行说明](./archive/v6/v6.12.0-release-notes.md)）；早期详情结合 [版本索引](#版本索引) 与 docs/plan/README.md 追溯。
- 年度复盘见 [2026 年度总结](./archive/2026-annual-summary.md)（基线 v7.21.0）。

## 候选与排期

- `candidates/`：未排期候选，按创建顺序编号 `NN-slug.md`，只写问题、现状、可选方案与风险，登记在 [候选索引](./candidates/README.md)。
- `scheduled/`：已排期归档，命名 `vX.Y-NN-slug.md`，保留来源方案以便追溯立项原因，登记在 [已排期索引](./scheduled/README.md)；正式方案正文写 `docs/plan/vX.Y/`。

**永久关闭的挂账**（v2.31 盘点，不再逐版重复）：记忆社区聚类、线上评测看板、跨设备云同步、能力自动安装、第三方 ZIP 目录、内容包自动更新、LLM 关系抽取/指代消解、单元格表格编辑、启动全库重解析。

## 远期版本展望

v7.1–v7.3 起的近期顺序与历史规划见 [next-versions-plan 历史归档](./archive/next-versions-plan-v6.14-plus.md#11-v71-起的迭代规划2026-12-09)（已过期，仅供追溯）；剧场自动引用、跨窗口同会话、后台定时回顾、自动写长期记忆、ASR/全双工与统一 3D 世界仍是后置方向，不视为承诺版本；新方向先落成 [候选](./candidates/README.md)。

## 版本方案文档标准结构

后续版本方案统一按此结构撰写：

1. **版本主题与目标**（一句话价值主张 + 成功指标）
2. **现状与痛点**（基于上一版本真实使用反馈）
3. **功能清单**（P0 必做 / P1 争取 / P2 留白，每条含用户故事、验收标准、技术要点、工作量）
4. **架构影响**（改动哪些包、数据模型迁移、接口变更）
5. **里程碑拆分**（可独立验收的垂直切片）
6. **风险与取舍**
7. **Non-Goals（本版本明确不做）**
