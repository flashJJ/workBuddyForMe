# 产品路线图与版本迭代方案

> 本文件夹是版本迭代方案与发布记录的归档处。
> v0–v7 已发布版本的总结与发行说明已按大版本移入 [`archive/`](./archive/)；根目录保留当前规划、候选与已排期方案。正式版本方案正文放 `docs/plan/vX.Y/`，发布后移入 `docs/plan/archive/vX/vX.Y/`。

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

## 当前状态

- 最新私库发布：**v7.11.0「窗口边缘栖居与空间转场」**（2026-12-21；Task 1–5 completed，受限范围正式启用 `go`：仅显式拖拽触发的置顶窗口边缘视觉附着（坐顶框+靠边），默认关闭/无自主寻窗；30 分钟长稳 + 100 次附着/脱离满足冻结预算，VRM0/VRM1 视觉 4/5；已合入 `main` 并推送 gitea/tencent，说明见 [v7.11.0](./scheduled/v7.11.0-window-edge-perching.md)）。v7.1.0–v7.3.0、v7.10.0 与 v7.11.0 均已打私库 tag；按用户要求**均未推 GitHub、未更新公开副本、未发 GitHub Release**；v7.4/v7.5/v7.7/v7.8/v7.9/v7.10/v7.71 同车代码随本列保留，状态与边界见发行说明。
- 最新公开发布：**v7.0.0「共同故事线：周度回顾与单聊回忆」**（2026-12-09；schema 70、备份 13，R7 Review PASS；私有双镜像与 GitHub 脱敏副本、tag 和 Windows Release 均完成，run `48181411665`。说明见 [v7.0.0](./archive/v7/v7.0.0-release-notes.md)，方案见 [v7.0 计划](../plan/archive/v7/v7.0/README.md)，博客见 [blog/v7.0](../../blog/v7.0/) 10 篇）。
- 上一公开发布：v6.21.0「记得同场与共同故事线底座」（2026-12-08；包含未单独发版的 v6.20；说明见 [v6.21.0](archive/v6/v6.21.0-release-notes.md)）；v6.19.0「同台参与」说明见 [v6.19.0](archive/v6/v6.19.0-release-notes.md)。
- 后续边界：v7.2 仅支持单 Web 实例共用 SQLite，多进程租约/代际恢复另行排期；v7.3 只做会议级单库、单只读工具，不做完整逐角色矩阵。v7.4 已于 2026-12-16 按用户现有 AC-6 口径收尾（带 blocked/限制）；v7.5 M0 已收尾、M1 保持 no-go/blocked；v7.7 第 2 轮独立 Review 有条件通过并关闭放行条件；v7.6 漫游决策门未通过。剧场自动引用、后台定时回顾、自动写记忆、逐角色完整能力矩阵与桌面空间能力继续另行立项。
- 上一版：v6.18「自然一点」——✅ 已发布 6.18.0；表情/口型/动作平滑、propRoot 演员锚点、SceneFacing、B-124/B-125 状态基准与控制面门禁；方案见 [docs/plan/archive/v6/v6.18](../plan/archive/v6/v6.18/README.md)，任务见 [tasks.md](../plan/archive/v6/v6.18/tasks.md)，发行说明见 [v6.18.0](archive/v6/v6.18.0-release-notes.md)。
- 上一版：v6.17「看得清道具」——随 v6.18.0 发布；`prop:<id>` 镜头目标在生成/加载/运行三时点闭环，按持有或落点席位特写；方案见 [docs/plan/archive/v6/v6.17](../plan/archive/v6/v6.17/README.md)，发行说明并入 [v6.18.0](archive/v6/v6.18.0-release-notes.md)。
- 上一版：v6.15「看得懂演出」——代码完成 6.15.0（未单独 tag，随 6.16.0 发布）；会话快照只读回放、内容包管理、客串卡编辑器、生成质量报告；发行说明见 [v6.15.0](archive/v6/v6.15.0-release-notes.md)。
- v6.14「收得住尾」——代码随 v6.16.0 发布，桌面端真机矩阵全部项已执行（低配档客串口径待产品确认）；删除 legacy 写开关与 P9 规则、内容包体检面板、五人构图 E2E、客串声线/Live2D 降级；方案见 [docs/plan/archive/v6/v6.14](../plan/archive/v6/v6.14/README.md)，发行说明见 [v6.14.0](archive/v6/v6.14.0-release-notes.md)。
- 后续规划（2026-12-21 更新）：v7.1/v7.2/v7.3/v7.10.0/v7.11.0 已打私库 tag、暂未发 GitHub；多实例 DB 租约列为后续可靠性项。v7.4 已按用户现有 AC-6 口径收尾（带 blocked/限制）；v7.5 M0 已收尾、M1 保持 no-go/blocked；v7.7 第 2 轮独立 Review 有条件通过并关闭放行条件；v7.6 保留原决策记录，桌面漫步需求已明确但步态/资源/隐私门未过。v7.9 已于 2026-12-20 完成窄切片收口（Task 1/2/3/4/5/6/7 全部 `completed`（Task 3 于当日用户授权后完成可选只读适配器，10 PASS/1 UNCOVERED、默认 disabled、不加入默认目录/安装包）；T7-5 独立只读复核 PASS 无 P0/P1；不自动单独发版/tag，是否单独发版待用户另行决策）。v7.11 已于 2026-12-21 发布收口（`v7.11.0` 私库 tag、GitHub 未发布；Task 1–5 completed，受限范围正式启用：仅显式拖拽窗口边缘视觉附着，默认关闭/无自主寻窗；保留 blocked/不支持边界）；空间线继续按[候选 19](./candidates/19-desktop-spatial-presence-agent.md)与[交接总表](../plan/desktop-spatial-delivery-handoff.md)。
- 开发提速四连（2026-12-22 已实施并验证，未发布/未打包/未打 tag）：迁移星枢 MetaBook P98/P103/P101/P102 文档与仓库治理经验——[v7.15 找得到：文档知识索引 v1](../plan/v7.15/README.md) → [v7.16 守得住：知识索引门禁与文档生命周期](../plan/v7.16/README.md) → [v7.17 减得轻：仓库健康、缓存与上下文预算](../plan/v7.17/README.md) → [v7.18 验得快：验证分层与热点文件治理](../plan/v7.18/README.md)。均只增文档/索引/脚本/门禁工具，不改业务行为与既有测试断言；存量 `check:msw`/`audit:patterns` 边界见各版 tasks，后续 [v7.19 清门禁](../plan/v7.19/README.md) 已修复这两项存量门禁，`pnpm check` 全链恢复 exit 0。
- 待确认结构整理计划（2026-12-22 拟定，未实施）：[v7.20 归位：docs/plan 归档收敛与文档链接门禁](../plan/v7.20/README.md)｜[v7.21 瘦身：roadmap 入口拆分与根目录卫生](../plan/v7.21/README.md)（来自结构审计：docs/plan 根目录 19 个版本目录与归档漂移、本 README 106.1KB、无链接门禁与非归档 13 条坏链、根目录残留/空目录）。
- 上一版：v6.12「请得来客串」——临时角色席位、客串契约与进退场、严格 actor 映射；发行说明见 [v6.12.0](archive/v6/v6.12.0-release-notes.md)，方案见 [docs/plan/archive/v6/v6.12](../plan/archive/v6/v6.12/README.md)。
- 上一版：v6.2「舞台表现力二期」——真实运镜、场景灯光、落点/双手道具/跨席共桌、导演台设置化与衣橱试点；发行说明见 [v6.2.0](archive/v6/v6.2.0-release-notes.md)，方案见 [docs/plan/archive/v6/v6.2](../plan/archive/v6/v6.2/README.md)。
- 上一版：v6.1「能登台的角色」——表演引擎、每日 AI 剧场、动作自然度与资产收口；发行说明见 [v6.1.0](archive/v6/v6.1.0-release-notes.md)，方案见 [docs/plan/archive/v6/v6.1](../plan/archive/v6/v6.1/README.md)。
- 上一版：v5.13.0「情绪与关系归她所有」——情绪、关系等级与共同里程碑归属改为每个形象一份；发行说明见 [v5.13.0](archive/v5/v5.13.0-release-notes.md)。
- 上一版：v5.12.0「她站在操作者这一层」——自我注入解绑助手记忆、跨助手近况与按需检索、时间/关系口径全局化；发行说明见 [v5.12.0](archive/v5/v5.12.0-release-notes.md)。
- 数据库：v7.0.0 已发布为 schema 70（故事回顾与来源依赖）、备份格式 13。历史会议默认关闭记忆读取/整理，新会议默认开启，正式记忆仍须用户确认。
- 文档归档：2026-12-09 起 v0–v7 已发布规划、博客和发行说明均按大版本归档；根目录只保留当前规划版本。迁移只移动文件并更新引用，详见 [plan 迁移记录](../plan/README.md#归档迁移记录)。
- 发布节奏：v6.21.0 为 v6 系列统一收尾，包含 v6.20；私有镜像只推工蜂（tencent）与 NAS Gitea，GitHub 公开副本仅通过 `scripts/publish-github.ps1` 逐条重放脱敏提交，排除 `blog/` 与 `docs/`（`docs/roadmap/` 例外），禁止直接推送本地 `main` 到 `origin`。

## 版本索引

| 版本 | 主题 | 状态 | 日期 | 方案 | 发行说明 | 博客 | Tag |
|---|---|---|---|---|---|---|---|
| v0.1 | 闭环：本地 AI 工作台最小可用 | ✅ 已发布 | 2026-09-21 | — | — | [博客](../../blog/archive/v0/v0.1/) | `v0.1` |
| v0.2 | 会动手、能离线：工具调用 + 本地模型 | ✅ 已发布 | 2026-09-21 | [方案](./archive/v0/v0.2-tool-calling-and-ollama.md) · [执行计划](./archive/v0/v0.2-execution-plan.md) | — | [博客](../../blog/archive/v0/v0.2/) | `v0.2` |
| v0.3 | 什么都能读：多模态视觉对话与 Office 解析 | ✅ 已发布 | 2026-09-22 | [方案](./archive/v0/v0.3-multimodal-and-rich-docs.md) | — | [博客](../../blog/archive/v0/v0.3/) | `v0.3.0` |
| v0.4 | 数据随身：备份/分享/自动更新 + OCR + 命令面板 | ✅ 已发布 | 2026-09 | [方案](./archive/v0/v0.4-data-portability-and-updates.md) | — | [博客](../../blog/archive/v0/v0.4/) | — |
| v0.5 | 记得住：长期记忆 + 上下文工程 | ✅ 已发布 | 2026-09-27 | [方案](./archive/v0/v0.5-memory-and-context.md) · [总结](./archive/v0/v0.5-release-summary.md) | — | [博客](../../blog/archive/v0/v0.5/) | `v0.5.0` |
| v0.6 | 会接活：MCP + 技能包 + 权限确认 | ✅ 已发布 | 2026-09-28 | [方案](./archive/v0/v0.6-skills-and-mcp.md) | — | [博客](../../blog/archive/v0/v0.6/) | `v0.6.0` |
| v0.7 | 看得见、动得了手：桌面 Agent | ✅ 已发布 | 2026-09-30 | [方案](./archive/v0/v0.7-computer-agent.md) | — | [博客](../../blog/archive/v0/v0.7/) | `v0.7.0` |
| v0.8 | Flow Studio：可视化工作流 DAG | ✅ 已发布 | 2026-10-05 | [方案](./archive/v0/v0.8-flow-studio.md) · [总结](./archive/v0/v0.8-release-summary.md) | — | [博客](../../blog/archive/v0/v0.8/) | `v0.8.0` |
| v0.9 | Flow Serving：执行解耦 + 本地 API/MCP | ✅ 已发布 | 2026-10-06 | [方案](./archive/v0/v0.9-flow-serving.md) · [总结](./archive/v0/v0.9-release-summary.md) | — | [博客](../../blog/archive/v0/v0.9/) | `v0.9.0` |
| v1.0 | 会说话的桌面伙伴：本地语音 + Live2D + 桌宠 | ✅ 已发布 | 2026-10-08 | [方案](../plan/archive/v1/v1.0/README.md) · [总结](./archive/v1/v1.0-release-summary.md) | — | [博客](../../blog/archive/v1/v1.0/) | `v1.0.0` |
| v1.1 | 内部加固：分层强制、工具结果压缩与契约防漂移 | ✅ 已发布 | 2026-10-09 | [方案](../plan/archive/v1/v1.1/README.md) · [总结](./archive/v1/v1.1-release-summary.md) | — | [博客](../../blog/archive/v1/v1.1/) | `v1.1.0` |
| v1.2 | 正式发布打磨：安装器、签名双态与发布流水线 | ✅ 已发布 | 2026-10-10 | [方案](../plan/archive/v1/v1.2/README.md) · [总结](./archive/v1/v1.2-release-summary.md) | [EN](./archive/v1/v1.2-release-notes-en.md) | [博客](../../blog/archive/v1/v1.2/) | `v1.2.0` |
| v1.3 | 知识变厚：编译式 RAG 与知识治理 | ✅ 已完成（无 tag） | 2026-10 | [方案](../plan/archive/v1/v1.3/README.md) · [总结](./archive/v1/v1.3-release-summary.md) | [EN](./archive/v1/v1.3-release-notes-en.md) | [博客](../../blog/archive/v1/v1.3/) | — |
| v1.4 | 会分工：规划/执行/审查最小多智能体协作 | ✅ 已发布 | 2026-10-11 | [方案](../plan/archive/v1/v1.4/README.md) · [总结](./archive/v1/v1.4-release-summary.md) | [EN](./archive/v1/v1.4-release-notes-en.md) | [博客](../../blog/archive/v1/v1.4/) | `v1.4.0` |
| v1.5 | 真机打磨：多库联合检索、弱模型协作收敛与语音热修 | ✅ 已完成（无 tag） | 2026-10-12 | [总结](./archive/v1/v1.5-release-summary.md) | — | [博客](../../blog/archive/v1/v1.5/) | — |
| v1.6 | 有情绪：跨回合心情/关系状态机 + 弱模型安全情绪协议 | ✅ 已发布 | 2026-10-13 | [分册](../plan/archive/v1/v1.6-v2.0/v1.6-情绪内核与桌宠交互.md) · [总结](./archive/v1/v1.6-release-summary.md) | [EN](./archive/v1/v1.6-release-notes-en.md) | — | `v1.6.0` |
| v1.7 | 有仪式：声明式剧情引擎、角色化提醒与打扰率统计 | ✅ 已发布 | 2026-10-14 | [分册](../plan/archive/v1/v1.6-v2.0/v1.7-事件演出与主动关怀.md) · [总结](./archive/v1/v1.7-release-summary.md) | [EN](./archive/v1/v1.7-release-notes-en.md) | — | `v1.7.0` |
| v2.0 | 有羁绊：关系双轴演算、VRM 形象与 mod 生态 | ✅ 已发布 | 2026-10-16 | [方案](../plan/archive/v2/v2.0/README.md) · [总结](./archive/v2/v2.0-release-summary.md) | [EN](./archive/v2/v2.0-release-notes-en.md) | — | `v2.0.0` |
| v2.1 | 会动：待机动作导入、动作池轮播与点击触发 | ✅ 已发布 | 2026-10-17 | [总结](./archive/v2/v2.1-release-summary.md) | [EN](./archive/v2/v2.1-release-notes-en.md) | [博客](../../blog/archive/v2/v2.1/) | `v2.1.0` |
| v2.2 | 有手感：动作段调度、状态驱动待机与交互动画图 | ✅ 已发布 | 2026-10-18 | [方案](../plan/archive/v2/v2.2/README.md) · [总结](./archive/v2/v2.2-release-summary.md) | [EN](./archive/v2/v2.2-release-notes-en.md) | [博客](../../blog/archive/v2/v2.2/) | `v2.2.0` |
| v2.3 | 用起来顺手：控件统一、窄窗响应式与开箱内容 | ✅ 已并入 v2.4.0 | 2026-10 | [方案](../plan/archive/v2/v2.3/README.md) · [总结](./archive/v2/v2.3-release-summary.md) | — | [博客](../../blog/archive/v2/v2.3/) | 随 `v2.4.0` |
| v2.4 | 装完即用：零配置首启、模板可触达与语音开箱 | ✅ 已发布 | 2026-10-22 | [方案](../plan/archive/v2/v2.4-product-comparison/README.md) · [总结](./archive/v2/v2.4-release-summary.md) | [EN](./archive/v2/v2.4-release-notes-en.md) | [博客](../../blog/archive/v2/v2.4/) | `v2.4.0` |
| v2.5 | 稳固底座：Next 15.5.28 安全升级与 Electron 44 换代 | ✅ 已发布 | 2026-10-22 | [方案](../plan/archive/v2/v2.5/README.md) · [安全基线](../plan/archive/v2/v2.5/01-安全基线与升级矩阵.md) | — | [博客](../../blog/archive/v2/v2.5/) | `v2.5.0` |
| v2.6 | 会沉淀：会议结论/行动项 + 记忆溯源 + Electron 45 | ✅ 已发布 | 2026-10-28 | [方案](../plan/archive/v2/v2.6/README.md) · [总结](./archive/v2/v2.6-release-summary.md) | [EN](./archive/v2/v2.6-release-notes-en.md) | [博客](../../blog/archive/v2/v2.6/) | `v2.6.0` |
| v2.7 | 会汇报：WorkSignal + 桌宠工作态 + 审批中心 | ✅ 已并入 v2.10.0 | 2026-10-29 | [路线](../plan/archive/v2/v2.7-v2.10/README.md) · [M5](../plan/archive/v2/v2.7/05-M5-验收.md) | — | [博客](../../blog/archive/v2/v2.7/) | 随 `v2.10.0` |
| v2.8 | 会计划：服务端持久作业 + 目标/计划/待办 | ✅ 已并入 v2.10.0 | 2026-10-29 | [M0](../plan/archive/v2/v2.8/00-M0-契约冻结.md) · [M5](../plan/archive/v2/v2.8/05-M5-验收.md) | — | [博客](../../blog/archive/v2/v2.8/) | 随 `v2.10.0` |
| v2.9 | 可复盘：事件日志 + 检索导出 + 大输出溢出 | ✅ 已并入 v2.10.0 | 2026-10-29 | [M0](../plan/archive/v2/v2.9/00-M0-契约冻结.md) · [M5](../plan/archive/v2/v2.9/05-M5-验收.md) | — | [博客](../../blog/archive/v2/v2.9/) | 随 `v2.10.0` |
| v2.10 | 可扩展：能力包 + 外部代理接口缝 | ✅ 已发布 | 2026-10-29 | [路线](../plan/archive/v2/v2.7-v2.10/README.md) · [总结](./archive/v2/v2.10-release-summary.md) | [EN](./archive/v2/v2.10-release-notes-en.md) | [博客](../../blog/archive/v2/v2.10/) | `v2.10.0` |
| v2.11 | 可扩展 II：六类 effect 全接通 + 本地 CLI 外部代理 | ✅ 已发布 | 2026-10-30 | [方案](../plan/archive/v2/v2.11/README.md) · [总结](./archive/v2/v2.11-release-summary.md) | [发行说明](./archive/v2/v2.11-release-notes.md) | [博客](../../blog/archive/v2/v2.11/) | `v2.11.0` |
| v2.12 | 可扩展 III：能力包签名、升级回滚与健康自检 | ✅ 已发布 | 2026-10-30 | [方案](../plan/archive/v2/v2.12/README.md) · [总结](./archive/v2/v2.12-release-summary.md) | [发行说明](./archive/v2/v2.12-release-notes.md) | [博客](../../blog/archive/v2/v2.12/) | `v2.12.0` |
| v2.13 | 可治理的 Agent：五档模式、策略即代码与审计账本 | ✅ 已发布 | 2026-10-31 | [方案](../plan/archive/v2/v2.13/README.md) · [总结](./archive/v2/v2.13-release-summary.md) | [发行说明](./archive/v2/v2.13-release-notes.md) | [博客](../../blog/archive/v2/v2.13/) | `v2.13.0` |
| v2.14 | 可维护：能升级、能回退、能定位、能对账 | ✅ 已发布 | 2026-10-31 | [方案](../plan/archive/v2/v2.14/README.md) · [总结](./archive/v2/v2.14-release-summary.md) | [发行说明](./archive/v2/v2.14-release-notes.md) | [博客](../../blog/archive/v2/v2.14/) | `v2.14.0` |
| v2.15 | 可运营：历史可清理、证据可锚定、凭证可轮换 | ✅ 已发布 | 2026-11-01 | [方案](../plan/archive/v2/v2.15/README.md) · [总结](./archive/v2/v2.15-release-summary.md) | [发行说明](./archive/v2/v2.15-release-notes.md) | [博客](../../blog/archive/v2/v2.15/) | `v2.15.0` |
| v2.16 | 可导航：目录按能力收拢、入口统一与结构门禁 | ✅ 已发布 | 2026-11-01 | [方案](../plan/archive/v2/v2.16/README.md) · [总结](./archive/v2/v2.16-release-summary.md) | [发行说明](./archive/v2/v2.16-release-notes.md) | [博客](../../blog/archive/v2/v2.16/) | `v2.16.0` |
| v2.17 | 可连通：厂商能力矩阵 + 内置联网工具与能力代理 | ✅ 已发布 | 2026-11-02 | [方案](../plan/archive/v2/v2.17/README.md) · [总结](./archive/v2/v2.17-release-summary.md) | [发行说明](./archive/v2/v2.17-release-notes.md) | [博客](../../blog/archive/v2/v2.17/) | `v2.17.0` |
| v2.18 | 可交付：图表、内容包与有出处的产物 | ✅ 已发布 | 2026-11-02 | [方案](../plan/archive/v2/v2.18/README.md) · [总结](./archive/v2/v2.18-release-summary.md) | [发行说明](./archive/v2/v2.18-release-notes.md) | [博客](../../blog/archive/v2/v2.18/) | `v2.18.0` |
| v2.19 | 看得懂文档：深度解析与可信 RAG | ✅ 已发布 | 2026-11-03 | [方案](../plan/archive/v2/v2.19/README.md) · [总结](./archive/v2/v2.19-release-summary.md) | [发行说明](./archive/v2/v2.19-release-notes.md) | [博客](../../blog/archive/v2/v2.19/) | `v2.19.0` |
| v2.20 | 看得见、分得清：过程图、光线与阶段化会话 | ✅ 已发布 | 2026-11-04 | [方案](../plan/archive/v2/v2.20/README.md) · [总结](./archive/v2/v2.20-release-summary.md) | [发行说明](./archive/v2/v2.20-release-notes.md) | [博客](../../blog/archive/v2/v2.20/) | `v2.20.0` |
| v2.21 | 会并行：自由分支会话与回传 | ✅ 已发布 | 2026-11-04 | [方案](../plan/archive/v2/v2.21/README.md) | [发行说明](./archive/v2/v2.21-release-notes.md) | [博客](../../blog/archive/v2/v2.21/) | `v2.21.0` |
| v2.22 | 收口：分支事件备份、终态回传与预算熔断 | ✅ 已发布 | 2026-11-04 | [方案](../plan/archive/v2/v2.22/README.md) | [发行说明](./archive/v2/v2.22-release-notes.md) | [博客](../../blog/archive/v2/v2.22/) | `v2.22.0` |
| v2.23 | 质感升级与桌面常驻托盘 | ✅ 已发布 | 2026-11-06 | [方案](../plan/archive/v2/v2.23/README.md) | [发行说明](./archive/v2/v2.23-release-notes.md) | [博客](../../blog/archive/v2/v2.23/) | `v2.23.0` |
| v2.24 | 过程可读、能力可用：工具体验收口与 MCP 生态 | ✅ 已发布 | 2026-11-07 | [方案](../plan/archive/v2/v2.24/README.md) | [发行说明](./archive/v2/v2.24-release-notes.md) | [博客](../../blog/archive/v2/v2.24/) | `v2.24.0` |
| v2.25 | 回归修复：舞台拖动、引用折叠、PTT 与 SearXNG 探测 | ✅ 已并入 v2.35.0 | 2026-11 | — | — | — | 随 `v2.35.0` |
| v2.26 | 记得久、说得清：双时态记忆、混合召回与分层压缩 | ✅ 已发布 | 2026-11-08 | [方案](../plan/archive/v2/v2.26/README.md) | [发行说明](./archive/v2/v2.26-release-notes.md) | [博客](../../blog/archive/v2/v2.26/) | `v2.26.0` |
| v2.27 | 答得可查：行内引用角标、来源定位与回合运行摘要 | ✅ 已发布 | 2026-11-09 | [方案](../plan/archive/v2/v2.27/README.md) | [发行说明](./archive/v2/v2.27-release-notes.md) | [博客](../../blog/archive/v2/v2.27/) | `v2.27.0` |
| v2.28 | 记忆可管：统计前端、审计轮转与约束撤销 | ✅ 已并入 v2.29.0 | 2026-11-09 | [方案](../plan/archive/v2/v2.28/README.md) | [发行说明](./archive/v2/v2.28-release-notes.md) | [博客](../../blog/archive/v2/v2.28/) | 随 `v2.29.0` |
| v2.29 | 文档可信：存量重解析、质量标记与低质收口 | ✅ 已发布 | 2026-11-09 | [方案](../plan/archive/v2/v2.29/README.md) | [发行说明](./archive/v2/v2.29-release-notes.md) | [博客](../../blog/archive/v2/v2.29/) | `v2.29.0` |
| v2.30 | 能力补齐：能力可见、审批可读与产物收口 | ✅ 已发布 | 2026-11-09 | [方案](../plan/archive/v2/v2.30/README.md) | [发行说明](./archive/v2/v2.30-release-notes.md) | [博客](../../blog/archive/v2/v2.30/) | `v2.30.0` |
| v2.31 | 记忆成图：关系边、一跳召回与空闲整理 | ✅ 已发布 | 2026-11-09 | [方案](../plan/archive/v2/v2.31/README.md) | [发行说明](./archive/v2/v2.31-release-notes.md) | [博客](../../blog/archive/v2/v2.31/) | `v2.31.0` |
| v2.32 | 数据可带走：预检前置、备份补全与产物打包 | ✅ 已并入 v2.33.0 | 2026-11-09 | [方案](../plan/archive/v2/v2.32/README.md) | [v2.33 说明](./archive/v2/v2.33-release-notes.md) | [博客](../../blog/archive/v2/v2.32/) | 随 `v2.33.0` |
| v2.33 | 备份可托付：加密归档、引用计数与恢复核对 | ✅ 已发布 | 2026-11-09 | [方案](../plan/archive/v2/v2.33/README.md) | [发行说明](./archive/v2/v2.33-release-notes.md) | [博客](../../blog/archive/v2/v2.33/) | `v2.33.0` |
| v2.34 | 备份可续：增量归档、链式恢复与基线完整性 | ✅ 已发布 | 2026-11-09 | [方案](../plan/archive/v2/v2.34/README.md) | [发行说明](./archive/v2/v2.34.0-release-notes.md) | [博客](../../blog/archive/v2/v2.34/) | `v2.34.0` |
| v2.35 | 回归修复与朗读：补合 v2.25 分支、会话朗读入口 | ✅ 已发布 | 2026-11-09 | — | [发行说明](./archive/v2/v2.35.0-release-notes.md) | — | `v2.35.0` |
| v3.0 | 肥鱼计划：原创鲸鱼娘陪伴（剧本/决策/小剧场） | ✅ 已发布 | 2026-11-14 | [方案](../plan/archive/v3/v3.0/README.md) · [总结](../plan/archive/v3/v3.0/version-summary.md) | [发行说明](../plan/archive/v3/v3.0/release-notes.md) | [博客](../../blog/archive/v3/v3.0/) | `v3.0.0` |
| v3.1 | 可插拔前置：能力/provider 注册表与动效内容注入 | ✅ 已发布 | 2026-11-15 | [方案](../plan/archive/v3/v3.1/README.md) · [总结](../plan/archive/v3/v3.1/version-summary.md) | [发行说明](../plan/archive/v3/v3.1/release-notes.md) | [博客](../../blog/archive/v3/v3.1/) | `v3.1.0` |
| v4.0 | 平台化一期：依赖拓扑、内容包与发布校验 | ✅ 已发布 | 2026-11-15 | [方案](../plan/archive/v4/v4.0/README.md) · [总结](../plan/archive/v4/v4.0/version-summary.md) | [发行说明](../plan/archive/v4/v4.0/release-notes.md) | [博客](../../blog/archive/v4/v4.0/) | `v4.0.0` |
| v4.1 | 陪伴质量可回放、性能预算可门禁 | ✅ 已发布 | 2026-11-16 | [方案](../plan/archive/v4/v4.1/README.md) · [总结](../plan/archive/v4/v4.1/version-summary.md) | [发行说明](../plan/archive/v4/v4.1/release-notes.md) | [博客](../../blog/archive/v4/v4.1/) | `v4.1.0` |
| v4.2 | 统一音频导演 | ✅ 已发布 | 2026-11-16 | [方案](../plan/archive/v4/v4.2/README.md) · [总结](../plan/archive/v4/v4.2/version-summary.md) | [发行说明](../plan/archive/v4/v4.2/release-notes.md) | [博客](../../blog/archive/v4/v4.2/) | `v4.2.0` |
| v4.3 | 内容与资产收口 | ✅ 已发布 | 2026-11-17 | [方案](../plan/archive/v4/v4.3/README.md) · [总结](../plan/archive/v4/v4.3/version-summary.md) | [发行说明](../plan/archive/v4/v4.3/release-notes.md) | [博客](../../blog/archive/v4/v4.3/) | `v4.3.0` |
| v4.4 | 背景与壁纸 | ✅ 已发布 | 2026-11-17 | [方案](../plan/archive/v4/v4.4/README.md) · [总结](../plan/archive/v4/v4.4/version-summary.md) | [发行说明](../plan/archive/v4/v4.4/release-notes.md) | [博客](../../blog/archive/v4/v4.4/) | `v4.4.0` |
| v4.5 | 一眼启动：启动画面、首启短片与视频壁纸 | ✅ 已发布 | 2026-11-17 | [方案](../plan/archive/v4/v4.5/README.md) · [总结](../plan/archive/v4/v4.5/version-summary.md) | [发行说明](../plan/archive/v4/v4.5/release-notes.md) | [博客](../../blog/archive/v4/v4.5/) | `v4.5.1` |
| v4.6 | 声线有归属：导入 VRM 声线绑定与 TTS 提效 | ✅ 已发布 | 2026-11-18 | [方案](../plan/archive/v4/v4.6/README.md) · [总结](../plan/archive/v4/v4.6/version-summary.md) | [发行说明](../plan/archive/v4/v4.6/release-notes.md) | [博客](../../blog/archive/v4/v4.6/) | `v4.6.0` |
| v4.6.1 | 模型下载修复：固定版本、断点续传与哈希校验 | ✅ 已并入 v4.10.0 | 2026-11-19 | [方案](../plan/archive/v4/v4.6.1/README.md) | — | [博客](../../blog/archive/v4/v4.6.1/) | 随 `v4.10.0` |
| v4.7 | 任务有上下文、能续跑：注入、压缩与检查点 | ✅ 已并入 v4.10.0 | 2026-11-19 | [方案](../plan/archive/v4/v4.7/README.md) · [总结](../plan/archive/v4/v4.7/version-summary.md) | — | [博客](../../blog/archive/v4/v4.7/) | 随 `v4.10.0` |
| v4.8 | 对话有策略：意图路由、按意图装配与压缩事件化 | ✅ 已并入 v4.10.0 | 2026-11-19 | [方案](../plan/archive/v4/v4.8/README.md) · [总结](../plan/archive/v4/v4.8/version-summary.md) | — | [博客](../../blog/archive/v4/v4.8/) | 随 `v4.10.0` |
| v4.9 | 统一上下文控制器：场景预算、提示词装包与快照 | ✅ 已并入 v4.10.0 | 2026-11-19 | [方案](../plan/archive/v4/v4.9/README.md) · [总结](../plan/archive/v4/v4.9/version-summary.md) | — | [博客](../../blog/archive/v4/v4.9/) | 随 `v4.10.0` |
| v4.10 | 上下文可见：跨场景快照面板、截断解释与拆分 | ✅ 已发布 | 2026-11-19 | [方案](../plan/archive/v4/v4.10/README.md) · [总结](../plan/archive/v4/v4.10/version-summary.md) | [发行说明](archive/v4/v4.10.0-release-notes.md) | [博客](../../blog/archive/v4/v4.10/) | `v4.10.0` |
| v4.11 | 联网有预算：抓取权限、并发、分层返回与窗口 | ✅ 已并入 v4.15.0 | 2026-11-20 | [方案](../plan/archive/v4/v4.11/00-tool-budget-and-fetch-harness-plan.md) · [验收方案](../plan/archive/v4/v4.11/01-automated-acceptance-and-ai-testing-plan.md) | [v4.15 说明](archive/v4/v4.15.0-release-notes.md) | [博客](../../blog/archive/v4/v4.11/) | 随 `v4.15.0` |
| v4.12 | 接线与意图可观测：hintApplied 与草稿建议 | ✅ 已并入 v4.15.0 | 2026-11-20 | [方案](../plan/archive/v4/v4.12/00-wiring-and-intent-observability-plan.md) | [v4.15 说明](archive/v4/v4.15.0-release-notes.md) | [博客](../../blog/archive/v4/v4.12/) | 随 `v4.15.0` |
| v4.13 | 代码健康度：产物导出、热点拆分与门禁补强 | ✅ 已并入 v4.15.0 | 2026-11-20 | [方案](../plan/archive/v4/v4.13/00-code-health-refactor-plan.md) | [v4.15 说明](archive/v4/v4.15.0-release-notes.md) | [博客](../../blog/archive/v4/v4.13/) | 随 `v4.15.0` |
| v4.14 | 桌宠动作接线与视觉巡检选型（纯规划） | ✅ 已并入 v4.15.0 | 2026-11-20 | [规格](../plan/archive/v4/v4.14/spec.md) · [任务](../plan/archive/v4/v4.14/tasks.md) | [v4.15 说明](archive/v4/v4.15.0-release-notes.md) | — | 随 `v4.15.0` |
| v4.15 | 动作契约收口、桌宠发起聊天与视觉巡检 L1 | ✅ 已发布 | 2026-11-20 | [规格](../plan/archive/v4/v4.15/spec.md) · [任务](../plan/archive/v4/v4.15/tasks.md) · [总结](../plan/archive/v4/v4.15/version-summary.md) | [发行说明](archive/v4/v4.15.0-release-notes.md) | [博客](../../blog/archive/v4/v4.15/) | `v4.15.0` |
| v4.16 | CI 稳定性：验收退出、超时隔离、E2E 重试与基线 | ✅ 已完成（无 tag） | 2026-11-20 | [规格](../plan/archive/v4/v4.16/spec.md) · [任务](../plan/archive/v4/v4.16/tasks.md) | — | — | — |
| v4.17 | 用得顺：限制可视化、错误可恢复与检索复用 | ✅ 已发布 | 2026-11-21 | [规格](../plan/archive/v4/v4.17/spec.md) · [任务](../plan/archive/v4/v4.17/tasks.md) · [总结](../plan/archive/v4/v4.17/version-summary.md) | [发行说明](archive/v4/v4.17.0-release-notes.md) | [博客](../../blog/archive/v4/v4.17/) | `v4.17.0` |
| v4.18 | 稳、找得到、可评测：故障恢复、跨域检索与回放 | ✅ 已发布 | 2026-11-22 | [选题](../plan/archive/v4/v4.18/README.md) · [规格](../plan/archive/v4/v4.18/spec.md) · [契约](../plan/archive/v4/v4.18/contracts.md) · [任务](../plan/archive/v4/v4.18/tasks.md) · [总结](../plan/archive/v4/v4.18/version-summary.md) | [发行说明](archive/v4/v4.18.0-release-notes.md) | [博客](../../blog/archive/v4/v4.18/) | `v4.18.0` |
| v4.19 | 补完：备用模型链、供应商健康度与回放对比 | ✅ 已发布 | 2026-11-22 | [选题](../plan/archive/v4/v4.19/README.md) · [规格](../plan/archive/v4/v4.19/spec.md) · [契约](../plan/archive/v4/v4.19/contracts.md) · [任务](../plan/archive/v4/v4.19/tasks.md) · [总结](../plan/archive/v4/v4.19/version-summary.md) | [发行说明](archive/v4/v4.19.0-release-notes.md) | [博客](../../blog/archive/v4/v4.19/) | `v4.19.0` |
| v4.20 | 快：首答与长会话体感 | ✅ 已发布 | 2026-11-22 | [选题](../plan/archive/v4/v4.20/README.md) · [规格](../plan/archive/v4/v4.20/spec.md) · [契约](../plan/archive/v4/v4.20/contracts.md) · [任务](../plan/archive/v4/v4.20/tasks.md) · [总结](../plan/archive/v4/v4.20/version-summary.md) · [性能基线](../plan/archive/v4/v4.20/perf-baseline.md) | [发行说明](archive/v4/v4.20.0-release-notes.md) | [博客](../../blog/archive/v4/v4.20/) | `v4.20.0` |
| v4.21 | 记得住、管得住：统一召回、冲突裁决与治理 | ✅ 已发布 | 2026-11-23 | [选题](../plan/archive/v4/v4.21/README.md) · [规格](../plan/archive/v4/v4.21/spec.md) · [契约](../plan/archive/v4/v4.21/contracts.md) · [任务](../plan/archive/v4/v4.21/tasks.md) · [总结](../plan/archive/v4/v4.21/version-summary.md) | [发行说明](archive/v4/v4.21.0-release-notes.md) | [博客](../../blog/archive/v4/v4.21/) | `v4.21.0` |
| v4.22 | 会编排：Controller Pipeline 与并行调度 | ✅ 已发布 | 2026-11-23 | [选题](../plan/archive/v4/v4.22/README.md) · [规格](../plan/archive/v4/v4.22/spec.md) · [契约](../plan/archive/v4/v4.22/contracts.md) · [任务](../plan/archive/v4/v4.22/tasks.md) · [总结](../plan/archive/v4/v4.22/version-summary.md) | [发行说明](archive/v4/v4.22.0-release-notes.md) | [博客](../../blog/archive/v4/v4.22/) | `v4.22.0` |
| v4.23 | 会扛事：Flow 持久化执行、续跑与节点超时 | ✅ 已发布 | 2026-11-23 | [选题](../plan/archive/v4/v4.23/README.md) · [规格](../plan/archive/v4/v4.23/spec.md) · [契约](../plan/archive/v4/v4.23/contracts.md) · [任务](../plan/archive/v4/v4.23/tasks.md) · [总结](../plan/archive/v4/v4.23/version-summary.md) | [发行说明](archive/v4/v4.23.0-release-notes.md) | [博客](../../blog/archive/v4/v4.23/) | `v4.23.0` |
| v4.24 | 会守时：cron 定时触发、持久化调度与错过补偿 | ✅ 已发布 | 2026-11-23 | [选题](../plan/archive/v4/v4.24/README.md) · [规格](../plan/archive/v4/v4.24/spec.md) · [契约](../plan/archive/v4/v4.24/contracts.md) · [任务](../plan/archive/v4/v4.24/tasks.md) · [总结](../plan/archive/v4/v4.24/version-summary.md) | [发行说明](archive/v4/v4.24.0-release-notes.md) | [博客](../../blog/archive/v4/v4.24/) | `v4.24.0` |
| v4.25 | 会来事：Webhook 与本地文件监听触发 | ✅ 已发布 | 2026-11-23 | [选题](../plan/archive/v4/v4.25/README.md) · [规格](../plan/archive/v4/v4.25/spec.md) · [契约](../plan/archive/v4/v4.25/contracts.md) · [任务](../plan/archive/v4/v4.25/tasks.md) · [总结](../plan/archive/v4/v4.25/version-summary.md) | [发行说明](archive/v4/v4.25.0-release-notes.md) | [博客](../../blog/archive/v4/v4.25/) | `v4.25.0` |
| v4.25.1 | 品牌一致性补丁：安装包与文档统一 WorkBuddyForMe | ✅ 已发布 | 2026-11-23 | [v4.25 方案](../plan/archive/v4/v4.25/README.md) | [补丁说明](archive/v4/v4.25.1-release-notes.md) | — | `v4.25.1` |
| v4.26 | 会排班：一流程多定时与 Webhook Secret 轮换 | ✅ 已发布 | 2026-11-24 | [选题](../plan/archive/v4/v4.26/README.md) · [规格](../plan/archive/v4/v4.26/spec.md) · [契约](../plan/archive/v4/v4.26/contracts.md) · [任务](../plan/archive/v4/v4.26/tasks.md) · [总结](../plan/archive/v4/v4.26/version-summary.md) | [发行说明](archive/v4/v4.26.0-release-notes.md) | [博客](../../blog/archive/v4/v4.26/) | `v4.26.0` |
| v5.0 | 会兜底：失败补偿、运行快照、治理、门控与 HMAC | ✅ 已发布 | 2026-11-24 | [选题](../plan/archive/v5/v5.0/README.md) · [规格](../plan/archive/v5/v5.0/spec.md) · [契约](../plan/archive/v5/v5.0/contracts.md) · [任务](../plan/archive/v5/v5.0/tasks.md) · [总结](../plan/archive/v5/v5.0/version-summary.md) | [发行说明](archive/v5/v5.0.0-release-notes.md) | [博客](../../blog/archive/v5/v5.0/) | `v5.0.0` |
| v5.0.1 | 兜底修正：补偿重启恢复与运行中心回归修复 | ✅ 已发布 | 2026-11-24 | [v5.0 方案](../plan/archive/v5/v5.0/README.md) · [总结](../plan/archive/v5/v5.0/version-summary.md) | [补丁说明](archive/v5/v5.0.1-release-notes.md) | — | `v5.0.1` |
| v5.1 | 会设防：目录边界、危险动作快照与按运行回滚 | ✅ 已发布 | 2026-11-24 | [选题](../plan/archive/v5/v5.1/README.md) · [规格](../plan/archive/v5/v5.1/spec.md) · [契约](../plan/archive/v5/v5.1/contracts.md) · [任务](../plan/archive/v5/v5.1/tasks.md) · [总结](../plan/archive/v5/v5.1/version-summary.md) | [发行说明](archive/v5/v5.1.0-release-notes.md) | [博客](../../blog/archive/v5/v5.1/) | `v5.1.0` |
| v5.2 | 会隔离：CLI 子代理与 PowerShell 的工具宿主沙箱 | ✅ 已发布 | 2026-11-25 | [选题](../plan/archive/v5/v5.2/README.md) · [规格](../plan/archive/v5/v5.2/spec.md) · [契约](../plan/archive/v5/v5.2/contracts.md) · [任务](../plan/archive/v5/v5.2/tasks.md) · [总结](../plan/archive/v5/v5.2/version-summary.md) | [发行说明](archive/v5/v5.2.0-release-notes.md) | [博客](../../blog/archive/v5/v5.2/) | `v5.2.0` |
| v5.3 | 会记事：受控自由记忆工作区 | ✅ 已发布 | 2026-11-26 | [选题](../plan/archive/v5/v5.3/README.md) · [规格](../plan/archive/v5/v5.3/spec.md) · [契约](../plan/archive/v5/v5.3/contracts.md) · [任务](../plan/archive/v5/v5.3/tasks.md) · [总结](../plan/archive/v5/v5.3/version-summary.md) | [发行说明](archive/v5/v5.3.0-release-notes.md) | [博客](../../blog/archive/v5/v5.3/) | `v5.3.0` |
| v5.4 | 记得准：规则与证据、任务级记忆评测、工作区收口 | ✅ 已发布 | 2026-11-26 | [选题](../plan/archive/v5/v5.4/README.md) · [规格](../plan/archive/v5/v5.4/spec.md) · [契约](../plan/archive/v5/v5.4/contracts.md) · [任务](../plan/archive/v5/v5.4/tasks.md) · [总结](../plan/archive/v5/v5.4/version-summary.md) | [发行说明](archive/v5/v5.4.0-release-notes.md) | [博客](../../blog/archive/v5/v5.4/) | `v5.4.0` |
| v5.5 | 信得过：对话内确认、变更可追溯、T2 扩展与冲突链 | ✅ 已发布 | 2026-11-27 | [选题](../plan/archive/v5/v5.5/README.md) · [规格](../plan/archive/v5/v5.5/spec.md) · [契约](../plan/archive/v5/v5.5/contracts.md) · [任务](../plan/archive/v5/v5.5/tasks.md) · [总结](../plan/archive/v5/v5.5/version-summary.md) | [发行说明](archive/v5/v5.5.0-release-notes.md) | [博客](../../blog/archive/v5/v5.5/) | `v5.5.0` |
| v5.6 | 在身边：在场基线、首启 60 秒、工作态身体化与舒适控制 | 随 v5.7.0 发布 | 2026-11-28 | [选题](../plan/archive/v5/v5.6/README.md) · [规格](../plan/archive/v5/v5.6/spec.md) · [契约](../plan/archive/v5/v5.6/contracts.md) · [任务](../plan/archive/v5/v5.6/tasks.md) · [总结](../plan/archive/v5/v5.6/version-summary.md) | [v5.7.0](archive/v5/v5.7.0-release-notes.md) | — | 随 `v5.7.0` |
| v5.7 | 被看见：键入增强 spike、Pet MCP 与 OBS 透明源 | ✅ 已发布 v5.7.0 | 2026-11-28 | [选题](../plan/archive/v5/v5.7/README.md) · [规格](../plan/archive/v5/v5.7/spec.md) · [契约](../plan/archive/v5/v5.7/contracts.md) · [任务](../plan/archive/v5/v5.7/tasks.md) · [总结](../plan/archive/v5/v5.7/version-summary.md) | [发行说明](archive/v5/v5.7.0-release-notes.md) | [博客](../../blog/archive/v5/v5.7/) 10 篇 | `v5.7.0` |
| v5.8 | 有自己：自我档案、自传体记忆、心愿、反思与自学习 | ✅ 已发布 v5.8.0 | 2026-11-28 | [选题](../plan/archive/v5/v5.8/README.md) · [规格](../plan/archive/v5/v5.8/spec.md) · [契约](../plan/archive/v5/v5.8/contracts.md) · [任务](../plan/archive/v5/v5.8/tasks.md) · [总结](../plan/archive/v5/v5.8/version-summary.md) | [发行说明](archive/v5/v5.8.0-release-notes.md) | [博客](../../blog/archive/v5/v5.8/) | `v5.8.0` |
| v5.9 | 陪得久：自我导入与迁移、关系写入、策略可解释可编辑、主动发起接系统通知 | ✅ 已发布 v5.9.0 | 2026-11-28 | [选题](../plan/archive/v5/v5.9/README.md) · [规格](../plan/archive/v5/v5.9/spec.md) · [契约](../plan/archive/v5/v5.9/contracts.md) · [任务](../plan/archive/v5/v5.9/tasks.md) · [总结](../plan/archive/v5/v5.9/version-summary.md) | [发行说明](archive/v5/v5.9.0-release-notes.md) | [博客](../../blog/archive/v5/v5.9/) | `v5.9.0` |
| v5.10 | 记得住日子：时间感注入、纪念日管理、纪念日提醒、时间线、每周回顾 | ✅ 已发布 v5.10.0 | 2026-11-28 | [选题](../plan/archive/v5/v5.10/README.md) · [规格](../plan/archive/v5/v5.10/spec.md) · [契约](../plan/archive/v5/v5.10/contracts.md) · [任务](../plan/archive/v5/v5.10/tasks.md) · [总结](../plan/archive/v5/v5.10/version-summary.md) | [发行说明](archive/v5/v5.10.0-release-notes.md) | [博客](../../blog/archive/v5/v5.10/) | `v5.10.0` |
| v5.11 | 她的自我跟着她走：自我数据进备份轨、日期提醒产出后提交 | ✅ 已发布 v5.11.0 | 2026-11-28 | [方案](../plan/archive/v5/v5.11/README.md) | [发行说明](archive/v5/v5.11.0-release-notes.md) | [博客](../../blog/archive/v5/v5.11/) 2 篇 | `v5.11.0` |
| v5.12 | 她站在操作者这一层：注入解绑、跨助手近况与按需检索、时间/关系全局化 | ✅ 已发布 v5.12.0 | 2026-11-29 | [方案](../plan/archive/v5/v5.12/README.md) | [发行说明](archive/v5/v5.12.0-release-notes.md) | [博客](../../blog/archive/v5/v5.12/) 2 篇 | `v5.12.0` |
| v5.13 | 情绪与关系归她所有：三表改 selfKey、全局关系、备份 schema 10 | ✅ 版本已收口 | 2026-11-29 | [方案](../plan/archive/v5/v5.13/README.md) · [规格](../plan/archive/v5/v5.13/spec.md) · [任务](../plan/archive/v5/v5.13/tasks.md) | [发行说明](archive/v5/v5.13.0-release-notes.md) | [博客](../../blog/archive/v5/v5.13/) 2 篇 | 待打 |
| v5.14 | 检索升级：消息 FTS5 trigram 与 2-gram 混合召回 | ✅ 随 v5.21.0 发布 | 2026-11-29 | [方案](../plan/archive/v5/v5.14/README.md) | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | [博客](../../blog/archive/v5/v5.14/) 3 篇 | `v5.21.0` |
| v5.15 | 恢复可解释：形象归属预检与关系面板文案 | ✅ 随 v5.21.0 发布 | 2026-11-29 | [方案](../plan/archive/v5/v5.15/README.md) | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | [博客](../../blog/archive/v5/v5.15/) 2 篇 | `v5.21.0` |
| v5.16 | 关系可对照：跨形象关系只读汇总 | ✅ 随 v5.21.0 发布 | 2026-11-29 | [方案](../plan/archive/v5/v5.16/README.md) | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | [博客](../../blog/archive/v5/v5.16/) 2 篇 | `v5.21.0` |
| v5.17 | 检索可评测：质量/性能评测与恢复后 FTS 重建回归 | ✅ 随 v5.21.0 发布 | 2026-11-29 | [方案](../plan/archive/v5/v5.17/README.md) | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | [博客](../../blog/archive/v5/v5.17/) 2 篇 | `v5.21.0` |
| v5.18 | 翻到的片段可查看：只读检索预览 | ✅ 随 v5.21.0 发布 | 2026-11-29 | [方案](../plan/archive/v5/v5.18/README.md) | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | [博客](../../blog/archive/v5/v5.18/) 2 篇 | `v5.21.0` |
| v5.19 | 片段可回到原对话：复用会话深链 | ✅ 随 v5.21.0 发布 | 2026-11-29 | [方案](../plan/archive/v5/v5.19/README.md) | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | [博客](../../blog/archive/v5/v5.19/) 1 篇 | `v5.21.0` |
| v5.20 | 精确到那段话：消息级深链与高亮 | ✅ 随 v5.21.0 发布 | 2026-11-29 | [方案](../plan/archive/v5/v5.20/README.md) | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | [博客](../../blog/archive/v5/v5.20/) 1 篇 | `v5.21.0` |
| v5.21 | 集成排查：检索并集、FTS 自愈、预览空态与恢复误报修复 | ✅ 已发布 v5.21.0 | 2026-11-29 | [方案](../plan/archive/v5/v5.21/README.md) | [v5.21.0](archive/v5/v5.21.0-release-notes.md) | [博客](../../blog/archive/v5/v5.21/) 5 篇 | `v5.21.0` |
| v6.0 | 表演与剧场：动作段落、走位镜头、道具交互、演出类型与每日 AI 剧场 | ✅ 随 v6.1.0 发布 | 2026-12-01 | [方案](../plan/archive/v6/v6.0/README.md) · [盘点](../plan/archive/v6/v6.0/01-capability-audit.md) · [表演模型](../plan/archive/v6/v6.0/02-performance-model.md) · [每日剧场](../plan/archive/v6/v6.0/03-daily-theater.md) · [里程碑](../plan/archive/v6/v6.0/04-milestones-and-tests.md) | [v6.1.0](archive/v6/v6.1.0-release-notes.md) | [blog/archive/v6/v6.0](../../blog/archive/v6/v6.0/) 4 篇 | 随 `v6.1.0` |
| v6.1 | 能登台的角色：动作自然度、3D 道具、BGM、按类型生成、引擎状态卡与资产收口 | ✅ 已发布 v6.1.0 | 2026-12-01 | [方案](../plan/archive/v6/v6.1/README.md) · [根因](../plan/archive/v6/v6.1/01-motion-naturalness.md) · [遗留项](../plan/archive/v6/v6.1/02-leftovers.md) | [v6.1.0](archive/v6/v6.1.0-release-notes.md) | [blog/archive/v6/v6.1](../../blog/archive/v6/v6.1/) 4 篇 | `v6.1.0` |
| v6.2 | 演得更真：真实运镜、场景灯光、落点与跨席共桌、观看偏好与衣橱试点 | ✅ 已发布 v6.2.0 | 2026-12-01 | [方案](../plan/archive/v6/v6.2/README.md) · [契约](../plan/archive/v6/v6.2/contracts.md) | [v6.2.0](archive/v6/v6.2.0-release-notes.md) | [blog/archive/v6/v6.2](../../blog/archive/v6/v6.2/) 4 篇 | `v6.2.0` |
| v6.3 | 她能听你导戏：能力清单、统一指令通道、智能体工具面、导演台、私聊与字幕 | ✅ 已发布 v6.3.0 | 2026-12-02 | [方案](../plan/archive/v6/v6.3/README.md) · [验收](../plan/archive/v6/v6.3/M5/spec.md) | [v6.3.0](archive/v6/v6.3.0-release-notes.md) | [blog/archive/v6/v6.3](../../blog/archive/v6/v6.3/) 4 篇 | `v6.3.0` |
| v6.4 | 她能单独住一间：私聊独立窗、多出口语音仲裁、跨窗同步、场戏执行与字幕播放对齐 | ✅ 已发布 v6.4.0 | 2026-12-03 | [方案](../plan/archive/v6/v6.4/README.md) · [契约](../plan/archive/v6/v6.4/contracts.md) · [验收](../plan/archive/v6/v6.4/M5/spec.md) | [v6.4.0](archive/v6/v6.4.0-release-notes.md) | [blog/archive/v6/v6.4](../../blog/archive/v6/v6.4/) 4 篇 | `v6.4.0` |
| v6.5 | 她能住下来：私聊窗 ASR、窗口驻留、轻打扰与体验收口 | ✅ 已发布 v6.5.0 | 2026-12-03 | [方案](../plan/archive/v6/v6.5/README.md) · [契约](../plan/archive/v6/v6.5/contracts.md) · [验收](../plan/archive/v6/v6.5/M5/spec.md) | [v6.5.0](archive/v6/v6.5.0-release-notes.md) | [blog/archive/v6/v6.5](../../blog/archive/v6/v6.5/) 4 篇 | `v6.5.0` |
| v6.6 | 姿态归位与持物组件化：坐标系归一、持物 grip、姿势巡检与手臂语义收归 motion | ✅ 已发布 v6.6.0 | 2026-12-03 | [方案](../plan/archive/v6/v6.6/README.md) · [规格](../plan/archive/v6/v6.6/spec.md) · [任务](../plan/archive/v6/v6.6/tasks.md) · [巡检](../plan/archive/v6/v6.6/pose-audit.md) | [v6.6.0](archive/v6/v6.6.0-release-notes.md) | [blog/archive/v6/v6.6](../../blog/archive/v6/v6.6/) 4 篇 | `v6.6.0`（本地） |
| v6.7 | 有据可依：参考驱动的动作库补全、预览白名单与动作目录 | ✅ 已发布 v6.9.0（一并收口） | 2026-12-03 | [方案](../plan/archive/v6/v6.7/README.md) · [任务](../plan/archive/v6/v6.7/tasks.md) · [参考来源](../plan/archive/v6/v6.7/reference-sources.md) | [v6.9.0](archive/v6/v6.9.0-release-notes.md) | [blog/archive/v6/v6.7](../../blog/archive/v6/v6.7/) 4 篇 | `v6.9.0`（本地） |
| v6.8 | 有张桌子：场景组与课桌，work-focus 自动出现/收起 | ✅ 已发布 v6.9.0（一并收口） | 2026-12-03 | [方案](../plan/archive/v6/v6.8/README.md) · [任务](../plan/archive/v6/v6.8/tasks.md) | [v6.9.0](archive/v6/v6.9.0-release-notes.md) | [blog/archive/v6/v6.8](../../blog/archive/v6/v6.8/) 4 篇 | `v6.9.0`（本地） |
| v6.9 | 串得起来：presence / 剧本 / 舞台全链路接入场景与行为 | ✅ 已发布 v6.9.0 · 补丁 v6.9.1 / v6.9.2 | 2026-12-03 | [方案](../plan/archive/v6/v6.9/README.md) · [任务](../plan/archive/v6/v6.9/tasks.md) | [v6.9.0](archive/v6/v6.9.0-release-notes.md) · [v6.9.1](archive/v6/v6.9.1-release-notes.md) · [v6.9.2](archive/v6/v6.9.2-release-notes.md) | [blog/archive/v6/v6.9](../../blog/archive/v6/v6.9/) 4 篇 | `v6.9.0` / `v6.9.1` / `v6.9.2`（本地） |
| v6.10 | 家当齐了：道具 15→28、场景组 4 套与多实例、舞台 scene cue | ✅ 已发布 v6.10.0 | 2026-12-03 | [方案](../plan/archive/v6/v6.10/README.md) · [任务](../plan/archive/v6/v6.10/tasks.md) | [v6.10.0](archive/v6/v6.10.0-release-notes.md) | [blog/archive/v6/v6.10](../../blog/archive/v6/v6.10/) 4 篇 | `v6.10.0`（本地） |
| v6.11 | 演得有大小：`scale` cue、舞台布局缩放、桌宠模型缩放；补丁舞台行为解锁 | ✅ 已发布 v6.11.0 · 补丁 v6.11.1 | 2026-12-03 | [方案](../plan/archive/v6/v6.11/README.md) · [任务](../plan/archive/v6/v6.11/tasks.md) | [v6.11.0](archive/v6/v6.11.0-release-notes.md) · [v6.11.1](archive/v6/v6.11.1-release-notes.md) | [blog/archive/v6/v6.11](../../blog/archive/v6/v6.11/) 4 篇 · [v6.11.1](../../blog/archive/v6/v6.11.1/) 2 篇 | `v6.11.0` / `v6.11.1`（本地） |
| v6.12 | 请得来客串：guest1/guest2 席位、客串契约与进退场、严格 actor 映射 | ✅ 已发布 v6.12.0 | 2026-12-03 | [方案](../plan/archive/v6/v6.12/README.md) · [任务](../plan/archive/v6/v6.12/tasks.md) | [v6.12.0](archive/v6/v6.12.0-release-notes.md) | [blog/archive/v6/v6.12](../../blog/archive/v6/v6.12/) 4 篇 | `v6.12.0`（本地） |
| v6.13 | 串得住演出：演出会话单一写者、内容注册表与统一校验、生成器原语派生、观测面板 | ✅ 随 v6.16.0 发布 | 2026-12-04 | [方案](../plan/archive/v6/v6.13/README.md) · [任务](../plan/archive/v6/v6.13/tasks.md) · [所有权](../plan/archive/v6/v6.13/ownership.md) · [M2 规格](../plan/archive/v6/v6.13/M2/spec.md) | [v6.13.0](archive/v6/v6.13.0-release-notes.md) | [blog/archive/v6/v6.13](../../blog/archive/v6/v6.13/) 4 篇 | `v6.16.0` |
| v6.14 | 收得住尾：单一写入口、内容体检面板、五人构图 E2E、客串声线/Live2D 降级 | ✅ 随 v6.16.0 发布 | 2026-12-04 | [方案](../plan/archive/v6/v6.14/README.md) · [任务](../plan/archive/v6/v6.14/tasks.md) · [真机清单](../plan/archive/v6/v6.14/M2/desktop-matrix.md) | [v6.14.0](archive/v6/v6.14.0-release-notes.md) | [blog/archive/v6/v6.14](../../blog/archive/v6/v6.14/) 4 篇 | `v6.16.0` |
| v6.15 | 看得懂演出：会话快照只读回放、内容包管理、客串卡编辑器、生成质量报告 | ✅ 已随 v6.16.0 发布 | 2026-12-04 | [方案](../plan/archive/v6/v6.15/README.md) · [任务](../plan/archive/v6/v6.15/tasks.md) · [契约](../plan/archive/v6/v6.15/contracts.md) | [v6.15.0](archive/v6/v6.15.0-release-notes.md) | [blog/archive/v6/v6.15](../../blog/archive/v6/v6.15/) 4 篇 | `v6.16.0` |
| v6.16 | 会排戏：导演轨道、多幕演出、编排评分与提示词目录派生 | ✅ 已发布 v6.16.0 | 2026-12-04 | [方案](../plan/archive/v6/v6.16/README.md) · [任务](../plan/archive/v6/v6.16/tasks.md) · [契约](../plan/archive/v6/v6.16/contracts.md) | [v6.16.0](archive/v6/v6.16.0-release-notes.md) | [blog/archive/v6/v6.16](../../blog/archive/v6/v6.16/) 4 篇 | `v6.16.0` |
| v6.17 | 看得清道具：`prop:<id>` 镜头目标三时点闭环、按持有/落点席位特写 | ✅ 随 v6.18.0 发布 | 2026-12-06 | [方案](../plan/archive/v6/v6.17/README.md) · [任务](../plan/archive/v6/v6.17/tasks.md) | 并入 [v6.18.0](archive/v6/v6.18.0-release-notes.md) | — | `v6.18.0` |
| v6.18 | 自然一点：表情/口型过渡、道具锚点、REST 防污染、发言者独立与窗口代际 | ✅ 已发布 v6.18.0 | 2026-12-06 | [方案](../plan/archive/v6/v6.18/README.md) · [任务](../plan/archive/v6/v6.18/tasks.md) · [复盘](../wiki/avatar-control/postmortem-repeated-fixes.md) | [v6.18.0](archive/v6/v6.18.0-release-notes.md) | [blog/archive/v6/v6.18](../../blog/archive/v6/v6.18/) 4 篇 | `v6.18.0` |
| v6.19 | 同台参与：舞台会议命令与 FIFO、turn 级停止、逐角色 TTS/口型、双端校准与幂等续发 | ✅ 已发布 v6.19.0 | 2026-12-08 | [方案](../plan/archive/v6/v6.19/README.md) · [任务](../plan/archive/v6/v6.19/tasks.md) | [v6.19.0](archive/v6/v6.19.0-release-notes.md) | [blog/archive/v6/v6.19](../../blog/archive/v6/v6.19/) 7 篇 | `v6.19.0` |
| v6.20 | 记得同场：分层记忆投影、会后候选确认、成员授权、来源与纠正/遗忘 | ✅ 随 v6.21.0 发布 | 2026-12-08 | [方案](../plan/archive/v6/v6.20/README.md) · [任务](../plan/archive/v6/v6.20/tasks.md) | [草稿](archive/v6/v6.20.0-release-notes.md) | [blog/archive/v6/v6.20](../../blog/archive/v6/v6.20/) 10 篇 | 随 `v6.21.0` |
| v6.21 | 故事线底座与 v6.20 会议记忆统一收尾：稳定事件、旧剧情迁移、授权年表、线索、遗忘与备份 12 | ✅ 已发布 v6.21.0；Windows 安装包与说明已上传，GitHub Release 仍为 draft（2026-12-09 核对） | 2026-12-08 | [方案](../plan/archive/v6/v6.21/README.md) · [任务](../plan/archive/v6/v6.21/tasks.md) | [v6.21.0](archive/v6/v6.21.0-release-notes.md) | [blog/archive/v6/v6.21](../../blog/archive/v6/v6.21/) 10 篇 | `v6.21.0` |
| v7.0 | 共同故事线：周度回顾草案、来源失效与单聊只读回忆 | ✅ 已发布 v7.0.0；GitHub 正式 Release 已发布 | 2026-12-09 | [方案](../plan/archive/v7/v7.0/README.md) · [任务](../plan/archive/v7/v7.0/tasks.md) | [v7.0.0](./archive/v7/v7.0.0-release-notes.md) | [blog/v7.0](../../blog/v7.0/) 10 篇 | `v7.0.0` |
| v7.1 | 会议故事回忆：独立开关、可信发言人、单次只读工具与来源追溯 | ✅ v7.1.0 已合入 `main` 并打私库 tag；GitHub 未发布；schema 71、备份 14 | 2026-12-11 | [方案](../plan/archive/v7/v7.1/README.md) · [证据](../plan/archive/v7/v7.1/tasks.md) | [发行说明](./scheduled/v7.1.0-meeting-story-recall.md) | 本轮不做公开博客 | `v7.1.0`（仅私库） |
| v7.2 | 会议可靠性与性能体验：持久幂等、重启对账、SSE 恢复、生产性能基线与设置懒挂载 | ✅ v7.2.0 已合入 `main` 并打私库 tag；GitHub 未发布；schema 72、备份 14；仅单 Web 实例 | 2026-12-11 | [方案](../plan/archive/v7/v7.2/README.md) · [证据](../plan/archive/v7/v7.2/tasks.md) · [Review](../plan/archive/v7/v7.2/review.md) | [发行说明](./scheduled/v7.2.0-meeting-reliability-performance.md) | 本轮不做公开博客 | `v7.2.0`（仅私库） |
| v7.3 | 会议级统一知识库与只读工具包垂直试点 | ✅ v7.3.0 已合入 `main` 并打私库 tag；GitHub 未发布；pass-with-notes；schema 73、备份 15 | 2026-12-11 | [方案](../plan/archive/v7/v7.3/README.md) · [规格](../plan/archive/v7/v7.3/spec.md) · [任务](../plan/archive/v7/v7.3/tasks.md) · [候选 15](./scheduled/v7.3-15-assistant-meeting-capability-matrix.md) | [发行说明](./scheduled/v7.3.0-meeting-knowledge-tools.md) | — | `v7.3.0`（仅私库） |
| v7.4 | 角色待机自然度：非周期微动、头眼/眨眼与语音调度 | ✅ 2026-12-16 收尾：Task 1–7 completed（带 blocked/限制）；AC-6 按用户现有口径 after 4/5/5；补 SPA 切会/延迟量化/全量门禁 21 条 exit 0，证据与 R5 复核入仓；保留 30s listening、独立 stage 窗、真实第三方 TTS/多人、无 lookAt 真机、全部 observer/GPU 内存等 blocked；随 v7.10.0 同车发布 | 2026-12-16 | [方案](../plan/archive/v7/v7.4/README.md) · [规格](../plan/archive/v7/v7.4/spec.md) · [任务](../plan/archive/v7/v7.4/tasks.md) · [Review](../plan/archive/v7/v7.4/review.md) | — | — | 随 `v7.10.0` |
| v7.5 | 舞台 locomotion M0：位移与脚底接触测量 | ✅ 2026-12-16 收尾：M0 Task 1–4 completed、阈值冻结、素材矩阵与 no-go 结论收口；M1 保持 no-go/blocked（无合格 start/loop/stop/turn、Shapeweld 仅本地候选）；证据与 R1 复核入仓；随 v7.10.0 同车发布 | 2026-12-16 | [规格](../plan/archive/v7/v7.5/spec.md) · [任务](../plan/archive/v7/v7.5/tasks.md) · [Review](../plan/archive/v7/v7.5/review.md) · [来源方案](./scheduled/v7.5-17-stage-locomotion.md) | — | — | 随 `v7.10.0` |
| v7.6 | Windows 桌宠窗口漫游 | ⏸ 原决策门未通过、暂不实现；桌面漫步需求已明确，后续从 v7.7 拆分推进，v7.6 保留历史编号 | — | [决策记录](../plan/archive/v7/v7.6/README.md) · [来源方案](./scheduled/v7.6-18-desktop-pet-roaming.md) | — | — | — |
| v7.7 | 360° 空间注意力与坐标底座 | ✅ 2026-12-16 收尾：Task 1A–6 completed，第 2 轮独立 Review 有条件通过并关闭 5 项放行条件（Task 2/5 保留 blocked 环境项）；随 v7.10.0 同车发布 | 2026-12-16 | [方案](../plan/archive/v7/v7.7/README.md) · [Review](../plan/archive/v7/v7.7/review.md) | — | — | 随 `v7.10.0` |
| v7.8 | 程序化步态判伪与底部短距漫游 | ✅ 2026-12-17 收尾：Task 1–7 completed（带 blocked/未覆盖环境项，Task 3 Round 2 单渲染通道 go）；随 v7.10.0 同车发布 | 2026-12-17 | [方案](../plan/archive/v7/v7.8/README.md) | — | — | 随 `v7.10.0` |
| v7.9 | 低频只读观察、目标接近与指示 | ✅ 2026-12-20 收口（窄切片）：Task 1/2/3/4/5/6/7 全部 completed（Task 3 于 2026-12-20 用户授权后完成可选外部只读适配器，Tools3000 v1.7.8/Windows-MCP 0.8.5 隔离安装、真实外连 10 PASS/1 UNCOVERED、默认 disabled；[task3-evidence](../plan/archive/v7/v7.9/evidence/task3-external-providers-20261220.json)）；Task 5 四份矩阵 12/17/10/9 PASS + T5-5 独立复核 PASS；Task 6 T6-1~T6-4 真机 18/18、16 PASS/1 UNCOVERED（game 外部源边界）、14/14、10/10 视觉包 + AC-7 用户评审通过（5/5/4/4、否决项 0）+ T6-5 独立复核 PASS；Task 7 最终 HEAD `be414204e` 四份矩阵 12/17/10/9 PASS、0 FAIL + TR-7.3 边界测试 + T7-5 独立复核 PASS 无 P0/P1（[task7-evidence.md](../plan/archive/v7/v7.9/task7-evidence.md)）；残余边界（UAC 真机/非 WPF 虚拟化/用户既有窗口·文件/桌面文件图标/外部 provider 真实非空搜索结果（索引未就绪 UNCOVERED）/game 外部源/用户个人录屏/自动候选转换/定时截图云端未实现）已登记，不宣称全量桌面识别；不自动单独发版/tag（是否单独发版待用户另行决策），v7.10.0 既成事实不变 | 2026-12-20 | [方案](../plan/archive/v7/v7.9/README.md) · [收口计划](../plan/archive/v7/v7.9/closure-plan.md) | — | — | 随 `v7.10.0`（部分） |
| v7.10 | 目标级授权的桌面任务执行 | ✅ v7.10.0 已合入 `main` 并打私库 tag；GitHub 未发布；Task 0–7 completed（Task 6 于 2026-12-20 用户授权后可选收口，默认 disabled、不新增 tag/发布）、独立 Review PASS（P2 全关闭，AC-7 4/5）；schema 74、备份 15 | 2026-12-20 | [方案](../plan/archive/v7/v7.10/README.md) · [规格](../plan/archive/v7/v7.10/spec.md) · [任务](../plan/archive/v7/v7.10/tasks.md) · [Review](../plan/archive/v7/v7.10/review.md) | [发行说明](./scheduled/v7.10.0-targeted-desktop-tasks.md) | [blog/v7.10](../../blog/v7.10/) 4 篇 | `v7.10.0`（仅私库） |
| v7.11 | 窗口边缘栖居与空间转场 | ✅ `v7.11.0` 已合入 `main` 并打私库 tag（2026-12-21）；GitHub 未发布；Task 1–5 completed，受限范围正式启用 `go`（仅显式拖拽置顶窗口视觉附着，默认关闭/无自主寻窗）；30 分钟长稳 + 100 次附着/脱离满足冻结预算，VRM0/VRM1 视觉 4/5；保留 blocked/不支持边界；Windows 安装包已本地构建（未签名）并归档 `J:\builds\archive\v7.11.0` | 2026-12-21 | [方案](../plan/archive/v7/v7.11/README.md) · [Task 5 验收与决策](../plan/archive/v7/v7.11/task5-acceptance-20261221.md) | [v7.11.0](./scheduled/v7.11.0-window-edge-perching.md) | — | `v7.11.0`（仅私库） |
| v7.12 | 她的生活：桌宠交互网关与人生叙事 | ✅ Task 0–5 已完成并提交 `5fb2dcbca`（2026-12-21），调试模式隔离真机验收 16/16 PASS；**未发布、未打包、未打 tag**；后续调整转入 v7.13 | 2026-12-21 | [方案](../plan/v7.12/README.md) · [规格](../plan/v7.12/spec.md) · [任务](../plan/v7.12/tasks.md) | — | — | — |
| v7.13 | 她的日常：口语化表达、漫步与点击修正、约束扩容与角色声音卡 | ✅ 已收口（2026-12-21）：Task 1–4 完成并提交推送私有远程；Task 5 验证通过（typecheck 18/18、shared 983、core 2892、web 3235、门禁与 ESLint 0 error）；**未发布、未打包、未打 tag** | 2026-12-21 | [方案](../plan/v7.13/README.md) · [规格](../plan/v7.13/spec.md) · [任务](../plan/v7.13/tasks.md) · [约束清单](../plan/v7.13/constraints-inventory.md) | — | — | — |
| v7.14 | 零配置傻瓜包：给配置做减法，让功能开箱即用 | ✅ 已实施并验证（2026-12-21；Task 1–7 完成）：能力清单单一真源 + 门禁、统一就绪/傻瓜包/修复 API 与 UI、首启一屏傻瓜包、自动默认与自愈、普通 6 卡 + 高级折叠（44 面板不删）、侧栏 4 主入口 + 工作台折叠、安装器内置离线语音包 + Edge 兜底；typecheck 18/18、定向测试与门禁通过、ESLint 0 error；未发布/未打包/未打 tag | 2026-12-21 | [方案](../plan/v7.14/README.md) · [规格](../plan/v7.14/spec.md) · [任务](../plan/v7.14/tasks.md) | — | — | — |
| v7.15 | 找得到：文档知识索引 v1 | ✅ 已实施并验证（2026-12-22）：docs 知识索引四层分治 + `build/query/digest`；884 个 md 覆盖、人工抽检 26 条、3 个真实问题实测读取压缩 84.2% / 95.3% / 98.4%；不改写既有文档与业务代码；未发布/未打包/未打 tag | 2026-12-22 | [方案](../plan/v7.15/README.md) · [规格](../plan/v7.15/spec.md) · [任务](../plan/v7.15/tasks.md) | — | — | — |
| v7.16 | 守得住：知识索引门禁与文档生命周期 | ✅ 已实施并验证（2026-12-22）：依赖 v7.15；`expand/refresh/check/build --check` + `check:knowledge` 接入 `pnpm check`；覆盖缺口/重复/悬空/状态/词表/哈希漂移/新版本登记门禁；夹具自测 9/9；未发布/未打包/未打 tag | 2026-12-22 | [方案](../plan/v7.16/README.md) · [规格](../plan/v7.16/spec.md) · [任务](../plan/v7.16/tasks.md) | — | — | — |
| v7.17 | 减得轻：仓库健康、缓存与上下文预算 | ✅ 已实施并验证（2026-12-22）：tracked 体量/大文件/忽略卫生检查 + 本地缓存 `prune --dry-run`（181 文件 / 153.1 MiB，零删除）+ 入口字节预算与规则块检查；自测 8/8；未发布/未打包/未打 tag | 2026-12-22 | [方案](../plan/v7.17/README.md) · [规格](../plan/v7.17/spec.md) · [任务](../plan/v7.17/tasks.md) | — | — | — |
| v7.18 | 验得快：验证分层与热点文件治理 | ✅ 已实施并验证（2026-12-22）：L1/L2/L3 验证分层矩阵 + `verify:fast` 改动映射（不替代全量，自测 5/5）、热点白名单只降不升 + 行为保持拆分试点 `contracts.ts` 296→249 + `cue-kinds.ts` 63（shared typecheck 与 152 测试通过、断言零改）；不改 CI/测试；未发布/未打包/未打 tag | 2026-12-22 | [方案](../plan/v7.18/README.md) · [规格](../plan/v7.18/spec.md) · [任务](../plan/v7.18/tasks.md) | — | — | — |
| v7.19 | 清门禁：修复存量 MSW 与模式门禁失败 | ✅ 已实施并验证（2026-12-22）：`check:msw` 7 个测试迁 MSW（web 5 + desktop 2，断言语义保留）、`audit:patterns` 25 处修复（P8 11 写明原因、P1 3 收敛 shared 常量、P2 规则识别 `killTree` 消除 11 误报）；`pnpm check` 全链 exit 0（128.0s）；未发布/未打包/未打 tag | 2026-12-22 | [方案](../plan/v7.19/README.md) · [规格](../plan/v7.19/spec.md) · [任务](../plan/v7.19/tasks.md) | — | — | — |
| v7.20 | 归位：docs/plan 归档收敛与文档链接门禁 | 📋 计划待确认（2026-12-22 拟定，未实施）：v7.1–v7.10/v7.71 共 11 目录迁入 `archive/v7/` + 全仓引用重写；新增 `check:doc-links`（非归档 13 坏链修复、archive 73 入只降不升基线）+ 知识索引路径迁移 | 2026-12-22 | [方案](../plan/v7.20/README.md) · [规格](../plan/v7.20/spec.md) · [任务](../plan/v7.20/tasks.md) | — | — | — |
| v7.21 | 瘦身：roadmap 入口拆分与根目录卫生 | 📋 计划待确认（2026-12-22 拟定，未实施）：拆分本 README 46.5KB 已发布记录到 `archive/released-history.md`（目标 ≤60KB）、归档 `next-versions-plan.md`、明确 plan/roadmap 单一事实源；删空目录 `tests/msw/`、更正 check-msw 文案、补 `.gitignore`/repo-health 策略与根目录残留约定 | 2026-12-22 | [方案](../plan/v7.21/README.md) · [规格](../plan/v7.21/spec.md) · [任务](../plan/v7.21/tasks.md) | — | — | — |

## 已发布记录（按版本倒序）

### v6.12.0 请得来客串（临时角色）

- 交付：`STAGE_SLOTS` 扩到 6 席（guest1/guest2），舞台 cast 上限 5；`Scene.guests`（≤2）与 cast 的 `guest:<id>` 一一对应；客串随 cast 预载、入场前隐藏、入口/出口走 v6.11 缩放通道；未知 actor 改 `actorSlotStrict` fail-closed 并计入降级。
- 变更：`buildScriptCast(cast, guests)`；默认站位/道具落点/会议兜底补齐六席；`slotRecord` 统一六席同值记录；生成器提示词允许可选 guests；无数据库迁移、无新增设置/依赖/资产。
- 验证：`pnpm check` 全绿；`pnpm test` 10/10（web 414 文件 1999 项）；客串 cast/排期/schema 校验单测；真机 5 人构图与长跑待补测。
- 未完成：加载失败独立降级清单、低配关闭、生成器角色卡原语。
- 链接：[发行说明](archive/v6/v6.12.0-release-notes.md) · [避坑 #62](../wiki/motion-library/pitfalls.md)

### v6.11.1 舞台行为解锁（站姿让位）

- 交付：`VrmStageStance` 改为 base 级 claim，行为声明腿脚时让位、退出后恢复；帧台账新增 `base:stage-stance`；舞台行为白名单 1 → 10（bow / hands-on-hips / chin-rest / hug / yawn / eat-rice / work-focus / wake / scold-fat / head-pat），idle/sleep/face-away/lifted/land 继续降级。
- 变更：`VrmStageStance.apply(bones, claimed)`、`VrmPoseLayer.stageStanceEnabled`；无数据库迁移、无新增设置/依赖/资产。
- 验证：定向 19 文件 85 项、全量 web 413 文件 1994 项、`pnpm check` 全绿；真机行为起止与腿部让位待补测。
- 链接：[发行说明](archive/v6/v6.11.1-release-notes.md) · [避坑 #61](../wiki/motion-library/pitfalls.md)

### v6.11.0 演得有大小（表演缩放）

- 交付：shared 新增 `scale` cue（0.6–1.8 / ≤5000ms / ease / returnOnEnd / actor，body 独占轨）；舞台按布局缩放并优先保头顶，滚轮反推除掉覆盖；桌宠在 `VrmSquash` 上叠表演倍率（0.6–1.3），refit 后不漂移；换场/收场统一回落。
- 变更：`ActorLayout` 增 `scaleOverride` / `transition`；`StageScriptPlayer` 拆到独立类型文件，cue 状态收进 `stage/script/cues/`；`VrmController.setScale` 与 `captureBaseScale(fromFit?)` 新增；无数据库迁移（schema 67）、备份 schema 10 不变、无新增设置项/依赖。
- 验证：`pnpm check` 全绿；`pnpm test` 10/10（web 413 文件 1993 项）；stage-script e2e 3/3；真机三席构图矩阵与 30 次长跑待补测。
- 未实施：舞台站姿所有权改造与行为白名单扩容（M3），顺延。
- 链接：[发行说明](archive/v6/v6.11.0-release-notes.md) · [避坑 #59 / #60](../wiki/motion-library/pitfalls.md)

### v6.10.0 家当齐了（道具扩容与场景组多实例）

- 交付：新增 13 个程序化道具（6 手持 + 7 场景，总量 15→28，约 322 KB）；场景组 1→4 套（desk-work / study-room / living-room / meeting-room）且支持同资产多实例（会议室双椅）；`VrmPropLayer` 落点表改按实例键、GLB 模板按实例克隆；舞台剧本新增 `scene` cue 按演员席位下发，未知场景组进降级清单。
- 变更：`SceneSetItem` 增 `key/seat`、`StagePropPlacement` 增 `prop`；`prop-manifest` 拆分 `prop-registry{,-stage}` 与 `prop-spec`；motion 新增 4 个 grip 与 `pinch` 手型；无数据库迁移（schema 67）、备份 schema 10 不变、无新增设置项/依赖。
- 验证：`pnpm check` 全绿；`pnpm test` 10/10（web 411 文件 1983 项）；定向 35 文件 177 项；资产预算与清单通过；真机矩阵（4 组 × 桌宠/舞台、双椅、按席 scene cue、60 轮长跑）待桌面端补测。
- 链接：[发行说明](archive/v6/v6.10.0-release-notes.md) · [避坑 #57 / #58](../wiki/motion-library/pitfalls.md)

### v6.9.2 行为驱动场景（道具反向确认）

- 交付：新增 `BehaviorSceneBinding`，渲染会话每帧按当前行为确认场景组是否仍需要（level-triggered）；行为切走/无映射/开关关闭只收起自己那一槽，换模型自动重建；presence 不再自行挂/收场景。
- 变更：`VrmSessionRuntime` 增加 `scenePropsEnabled`、`VrmCanvas` / `AvatarCanvasRouter` 增加同名 prop；adapter 自动绑定移除，显式 `scene` cue 保留；无数据库迁移、无新增设置/依赖/资产。
- 验证：`pnpm check` / `pnpm test` 全绿；真机直接 `playBehaviorNow('behavior.work-focus')` 自动补桌、其他通道清空不影响、停止行为自动收起、`moment.desk-work` 5s 收桌无残留。
- 链接：[发行说明](archive/v6/v6.9.2-release-notes.md) · [避坑 #56](../wiki/motion-library/pitfalls.md)

### v6.9.1 场景组所有权修复

- 交付：场景组按占用者分槽（presence / script / directive），任一方收起不误删别人的桌子；剧本行为 cue 自动带出 `BEHAVIOR_SCENES` 场景组，`moment.work-rest` 等不再「伏案没桌」。
- 变更：`VrmController.syncStageScene(owner, placements)` 新入口；场景组模块迁入 `vrm/props/scene/`；无数据库迁移、无新增设置/依赖/资产。
- 验证：`pnpm check` 全绿；真机 presence→剧本清空后桌子保留、`moment.work-rest` 1.3s 有桌 / 3.5s 随行为收起、`moment.desk-work` 0.4s 出现 / 5.2s 收起 / 6.4s 行为回 null。
- 链接：[发行说明](archive/v6/v6.9.1-release-notes.md) · [避坑 #55](../wiki/motion-library/pitfalls.md)

### v6.9 动作底座三连（有据可依 → 有张桌子 → 串得起来）

- 交付：桌边 12 姿势（8 可预览 + 4 内部帧）、5 条桌边动作（含 26s `work-cycle`）与 `PREVIEW_POSES` 白名单；`scene.desk-work` 场景组 + 课桌/笔记本/纸张资产（131.2 KB），presence 随 `behavior.work-focus` 整组挂载/收起并有 `petScenePropsEnabled` 降级开关；剧本新增 `scene` cue、`SceneCueDriver` 引用计数、生成器提示词与内置场戏 `moment.desk-work`。
- 变更：无数据库迁移（schema 67）、备份 schema 10 不变；新增设置项 `petScenePropsEnabled`（默认开）；新增 `sceneSetIdForBehavior` / `scenePlacements` 与 `PREVIEW_POSES` 导出；修复行为 Composer 的 mask 组判断（T-pose）与剧本控制器包装层漏转发 `syncStageProps`。
- 验证：`pnpm check` 全绿；`pnpm test` 10/10（web 408 文件 1974 项、motion 11 项、shared 89 文件）；真机 `moment.desk-work` 场景期三件齐、结束清空；场景组挂载/收起长跑 60 轮无残留。
- 链接：[v6.7 方案](../plan/archive/v6/v6.7/README.md) · [v6.8 方案](../plan/archive/v6/v6.8/README.md) · [v6.9 方案](../plan/archive/v6/v6.9/README.md) · [发行说明](archive/v6/v6.9.0-release-notes.md)

### v6.6 姿态归位与持物组件化

- 交付：VRM0 躯干坐标系归一（`Skeleton.rigFrame`）；持物 grip 组件（掌心托杯 / 握拳握花 / 手机麦克风掌心朝内）；真机巡检 116 项并修复抱臂、护头、撑桌悬空、伏案僵尸感；手臂意图、pose.arms 与 grip 收归 `@wbfm/motion`，预览/动作/行为三条路径同源。
- 变更：新增 `pose.hold-*` 与 `support`/`stem-grip` 手型；`PoseDefinition.arms`；web `animation/arms/{intents,pose-intents,prop-grips}.ts` 删除；无数据库迁移（schema 67）、备份 schema 10 不变、无新增依赖与资产。
- 验证：`pnpm check` 全绿；`pnpm test` 10/10（web 406 文件 1965 项、motion 9 项）；真机鞠躬前倾、持物与舞台三席起播正常。
- 链接：[方案](../plan/archive/v6/v6.6/README.md) · [巡检](../plan/archive/v6/v6.6/pose-audit.md) · [发行说明](archive/v6/v6.6.0-release-notes.md)

### v5.4 记得准：规则与证据、任务级记忆评测、工作区收口

- 交付：`rule` 记忆与验证三列（迁移 v060，`LATEST_SCHEMA_VERSION` 59 → 60）；未验证规则不进入系统提示；T2 批量合并/跨助手导入（永不自动、到期拒绝）；工作区逐行 diff、四档可配限额、版本/事件真实裁剪、Markdown 单文件/zip 导入；任务级记忆评测脚本与 mock 基线。
- 变更：召回只注入 confirmed 规则并记录 trace；`MemoryWorkspaceReviewAction` 增加 `import`；`memories.json` 携带验证三列；手工创建接口支持可选 `subjectKey`。
- 验证：`pnpm check` 全绿、`pnpm selftest` 全绿、定向 E2E 4/4；迁移/备份回归通过；任务级评测对照 0% / 基线 100%，PASS。
- 链接：[方案](../plan/archive/v5/v5.4/README.md) · [总结](../plan/archive/v5/v5.4/version-summary.md) · [发行说明](archive/v5/v5.4.0-release-notes.md) · [博客](../../blog/archive/v5/v5.4/) 4 篇

### v5.3 会记事：受控自由记忆工作区

- 交付：虚拟记忆工作区（节点/版本/链接/FTS/审计/复核，路径约束与配额）、9 个 memory tool、dashboard + 片段召回、dreaming 六类动作、T0/T1/T2 信任分级、复核到期调度、每日摘要、一键撤销、Markdown 导出、设置页工作区面板；迁移 v059，`LATEST_SCHEMA_VERSION` 58 → 59。
- 变更：备份 events 轨新增 `memoryWorkspace.json`；增量按 `updatedAt` 过滤、恢复时较新覆盖；只有工作区的归档也会被自动恢复。
- 验证：`pnpm check` 全绿、`pnpm selftest` 7/7、定向 E2E 5/5；database 332、backup 79、core 工作区 6、i18n 35、web 记忆 17。
- 链接：[方案](../plan/archive/v5/v5.3/README.md) · [总结](../plan/archive/v5/v5.3/version-summary.md) · [发行说明](archive/v5/v5.3.0-release-notes.md) · [博客](../../blog/archive/v5/v5.3/) 2 篇

### v5.2 会隔离：CLI 子代理与 PowerShell 的工具宿主沙箱

- 交付：CLI 子代理与桌面控制 PowerShell 经 `@wbfm/sandbox` 在 AppContainer 内执行，授权根外写入被拒；ACL 随授权根增删自动同步；策略可选沙箱/应用层/关闭，无人值守一律 fail-closed；补 5 个沙箱审计事件与健康面板。
- 变更：无数据库迁移，`LATEST_SCHEMA_VERSION` 保持 58；按小版本策略只推工蜂、不构建安装包。
- 验证：sandbox 16/16、shared 60/60、`pnpm selftest` 7/7、`pnpm check` 全绿；真机授权根内可写、根外拒绝。
- 链接：[方案](../plan/archive/v5/v5.2/README.md) · [总结](../plan/archive/v5/v5.2/version-summary.md) · [发行说明](archive/v5/v5.2.0-release-notes.md) · [博客](../../blog/archive/v5/v5.2/) 2 篇

### v5.1 会设防：应用层目录边界、危险动作快照与按运行回滚

- 交付：文件路径守卫（默认 `<dataRoot>/workspace`、最多追加 8 个根；系统目录/盘根/UNC 始终拒绝）、危险动作快照（SHA-256 内容寻址去重）、按运行回滚与设置页「工作区与快照」；迁移 v058 纯加法，`LATEST_SCHEMA_VERSION` 57 → 58。
- 链接：[选题](../plan/archive/v5/v5.1/README.md) · [总结](../plan/archive/v5/v5.1/version-summary.md) · [发行说明](archive/v5/v5.1.0-release-notes.md) · [博客](../../blog/archive/v5/v5.1/)

### v5.0.1 兜底修正：补偿重启恢复、无人值守语义与运行中心回归修复

- 交付：补偿重放沿用原运行 `trigger`；`retrying` 收敛与重启恢复；中文错误分类；运行列表与清理性能；保留清理改按 `finished_at` 计算；无迁移，schema 仍 57，安装包 258.65 MB（SHA256 `55364368…d2485fe`）。
- 链接：[v5.0 方案](../plan/archive/v5/v5.0/README.md) · [发行说明](archive/v5/v5.0.1-release-notes.md)

### v5.0 会兜底：失败补偿、运行快照、运行治理、Agent 门控与 Webhook HMAC

- 交付：失败补偿队列（最多 3 次，退避 30s/2m/10m）、批量重放（≤20 条）、九类错误分类、运行图快照与版本差异提示、运行保留清理与健康面板、Agent 写工具门控、Webhook HMAC；迁移 v057（五次加法迁移），`LATEST_SCHEMA_VERSION = 57`，安装包 258.65 MB（SHA256 `ca1cf21a…edff23`）。
- 链接：[选题](../plan/archive/v5/v5.0/README.md) · [总结](../plan/archive/v5/v5.0/version-summary.md) · [发行说明](archive/v5/v5.0.0-release-notes.md) · [博客](../../blog/archive/v5/v5.0/)

### v4.26 会排班：一流程多定时（≤5，独立时区）与 Webhook Secret 轮换

- 交付：每个流程最多 5 条定时，各带独立 cron 与 IANA 时区；Webhook Secret 原地轮换，触发器 id 与 URL 不变、旧钥即时失效；迁移 v056 重建 `workflow_schedules`，`LATEST_SCHEMA_VERSION = 56`，安装包 258.48 MB（SHA256 `1f7b3190…77e106`）。
- 链接：[选题](../plan/archive/v4/v4.26/README.md) · [总结](../plan/archive/v4/v4.26/version-summary.md) · [发行说明](archive/v4/v4.26.0-release-notes.md) · [博客](../../blog/archive/v4/v4.26/)

### v4.25 会来事：Webhook 与本地文件监听触发（含 v4.25.1 品牌补丁）

- 交付：新增 Webhook 与本地文件监听触发；v4.25.1 把安装包与文档品牌统一为 WorkBuddyForMe；迁移 v055 纯加法，`LATEST_SCHEMA_VERSION = 55`。
- 链接：[选题](../plan/archive/v4/v4.25/README.md) · [总结](../plan/archive/v4/v4.25/version-summary.md) · [发行说明](archive/v4/v4.25.0-release-notes.md) · [v4.25.1 补丁](archive/v4/v4.25.1-release-notes.md) · [博客](../../blog/archive/v4/v4.25/)

### v4.24 会守时：cron 定时触发、持久化调度、单飞与错过补偿

- 交付：新增 `workflow_schedules` 与到期索引，cron 持久化调度、单飞执行与错过补偿（只补跑一次）；迁移 v054 纯加法，`LATEST_SCHEMA_VERSION = 54`。
- 链接：[选题](../plan/archive/v4/v4.24/README.md) · [总结](../plan/archive/v4/v4.24/version-summary.md) · [发行说明](archive/v4/v4.24.0-release-notes.md) · [博客](../../blog/archive/v4/v4.24/)

### v4.23 会扛事：Flow 持久化执行、自动续跑、重试退避与节点超时

- 交付：Flow 运行持久化、自动续跑、节点级重试退避与超时；零数据库迁移，备份格式与 schema 不变。
- 链接：[选题](../plan/archive/v4/v4.23/README.md) · [总结](../plan/archive/v4/v4.23/version-summary.md) · [发行说明](archive/v4/v4.23.0-release-notes.md) · [博客](../../blog/archive/v4/v4.23/)

### v4.22 会编排：Controller Pipeline 三段装配与 Flow 就绪集合并行调度

- 交付：Controller Pipeline 三段装配与 Flow 就绪集合并行调度；零数据库迁移，备份格式与 schema 不变。
- 链接：[选题](../plan/archive/v4/v4.22/README.md) · [总结](../plan/archive/v4/v4.22/version-summary.md) · [发行说明](archive/v4/v4.22.0-release-notes.md) · [博客](../../blog/archive/v4/v4.22/)

### v4.21 记得住、管得住：统一召回、冲突裁决与用户治理

- 交付：记忆统一召回与冲突裁决，补用户侧治理入口。
- 链接：[选题](../plan/archive/v4/v4.21/README.md) · [总结](../plan/archive/v4/v4.21/version-summary.md) · [发行说明](archive/v4/v4.21.0-release-notes.md) · [博客](../../blog/archive/v4/v4.21/)

### v4.20 快：首答与长会话体感

- 交付：首答与长会话体感优化，并入语音后续、回放 PR、知识动作、备用链与健康度导出；新增性能基线 `perf-baseline.md`。
- 链接：[选题](../plan/archive/v4/v4.20/README.md) · [总结](../plan/archive/v4/v4.20/version-summary.md) · [性能基线](../plan/archive/v4/v4.20/perf-baseline.md) · [发行说明](archive/v4/v4.20.0-release-notes.md) · [博客](../../blog/archive/v4/v4.20/)

### v4.19 补完：备用模型链、供应商健康度、回放对比与知识复制

- 交付：备用模型链、供应商健康度、回放对比、知识复制、桌宠入口与对话自适应宽度。
- 链接：[选题](../plan/archive/v4/v4.19/README.md) · [总结](../plan/archive/v4/v4.19/version-summary.md) · [发行说明](archive/v4/v4.19.0-release-notes.md) · [博客](../../blog/archive/v4/v4.19/)

### v4.18 稳、找得到、可评测：模型故障恢复、跨域检索与离线 A/B 回放

- 交付：模型故障恢复、跨域检索、离线 A/B 回放三件套。
- 链接：[选题](../plan/archive/v4/v4.18/README.md) · [总结](../plan/archive/v4/v4.18/version-summary.md) · [发行说明](archive/v4/v4.18.0-release-notes.md) · [博客](../../blog/archive/v4/v4.18/)

### v4.17 用得顺：限制可视化、错误可恢复、首启三选一与检索复用

- 交付：限制可视化、错误可恢复、首启三选一与检索复用；无新增迁移，备份格式不变。
- 链接：[规格](../plan/archive/v4/v4.17/spec.md) · [任务](../plan/archive/v4/v4.17/tasks.md) · [发行说明](archive/v4/v4.17.0-release-notes.md) · [博客](../../blog/archive/v4/v4.17/)

### v4.16 CI 稳定性：验收退出、超时隔离、E2E 重试与视觉基线

- 交付：验收退出码统一、超时隔离、E2E 重试与视觉基线；缺陷登记归档到 `wiki/bug-registry.md`；无 tag、无发行说明。
- 链接：[规格](../plan/archive/v4/v4.16/spec.md) · [任务](../plan/archive/v4/v4.16/tasks.md)

### v4.15 动作契约收口、桌宠发起聊天与视觉巡检 L1

- 交付：桌宠动作契约收口、桌宠发起聊天、视觉巡检 L1；无新增迁移，备份格式不变。
- 链接：[规格](../plan/archive/v4/v4.15/spec.md) · [任务](../plan/archive/v4/v4.15/tasks.md) · [总结](../plan/archive/v4/v4.15/version-summary.md) · [发行说明](archive/v4/v4.15.0-release-notes.md) · [博客](../../blog/archive/v4/v4.15/)

### v4.11–v4.14 联网预算、接线可观测、代码健康与动作接线（统一 tag v4.15.0）

- 交付：v4.11 抓取权限/并发/分层返回与上下文窗口；v4.12 `hintApplied`、草稿建议与按状态清空记忆；v4.13 产物导出、热点拆分与门禁补强；v4.14 桌宠动作接线与视觉巡检选型（纯规划）。
- 链接：[v4.11 方案](../plan/archive/v4/v4.11/00-tool-budget-and-fetch-harness-plan.md) · [v4.12 方案](../plan/archive/v4/v4.12/00-wiring-and-intent-observability-plan.md) · [v4.13 方案](../plan/archive/v4/v4.13/00-code-health-refactor-plan.md) · [v4.14 规格](../plan/archive/v4/v4.14/spec.md) · [发行说明](archive/v4/v4.15.0-release-notes.md)

### v4.10 上下文可见：跨场景快照面板、截断解释与构成拆分

- 交付：跨场景上下文快照面板、截断解释与构成拆分；v4.6 迁移 v052、v4.7 迁移 v053，`LATEST_SCHEMA_VERSION = 53`。
- 链接：[选题](../plan/archive/v4/v4.10/README.md) · [总结](../plan/archive/v4/v4.10/version-summary.md) · [发行说明](archive/v4/v4.10.0-release-notes.md) · [博客](../../blog/archive/v4/v4.10/)

### v4.7–v4.9 任务续跑、对话策略与统一上下文控制器（统一 tag v4.10.0）

- 交付：v4.7 任务上下文注入、步骤压缩、检查点与完整回投；v4.8 意图路由、按意图装配、压缩事件化与记忆意图；v4.9 统一上下文控制器的场景预算、提示词装包与跨域快照。
- 链接：[v4.7 方案](../plan/archive/v4/v4.7/README.md) · [v4.8 方案](../plan/archive/v4/v4.8/README.md) · [v4.9 方案](../plan/archive/v4/v4.9/README.md) · [发行说明](archive/v4/v4.10.0-release-notes.md)

### v4.6–v4.6.1 声线有归属与模型下载修复（v4.6.1 无 tag，随 v4.10.0）

- 交付：v4.6 把声线解析收成共用函数、给导入 VRM 增加可持久化声线绑定，并修掉改语速整模型重建、预热只跑一次、短句重复合成三处浪费（迁移 v052 → 52，安装包 273.23 MB，SHA256 `e333ac9e…87f3fb`）；v4.6.1 给 377 个文件约 394MB 的多角色语音模型固定 revision、修正清单并给大文件加 SHA256，下载器补重试、超时、Range 续传、流式写盘与内容校验，状态刷新以磁盘为准。
- 链接：[v4.6 方案](../plan/archive/v4/v4.6/README.md) · [v4.6 总结](../plan/archive/v4/v4.6/version-summary.md) · [v4.6 发行说明](../plan/archive/v4/v4.6/release-notes.md) · [v4.6.1 方案](../plan/archive/v4/v4.6.1/README.md) · [v4.6.1 博客](../../blog/archive/v4/v4.6.1/)

### v4.5 一眼启动：启动画面、首启短片与视频壁纸

- 交付：640×360 无边框启动窗按「准备环境/启动本地服务/载入工作台」显示进度；首启播放 8 秒《潮汐开门》并复用为视频壁纸；4.5.1 修覆盖安装后安装器拉起与完成页遮挡；零迁移，安装包 273.22 MB（SHA256 `c5dc07ac…717acefd`）；验证打包态 e2e 12/12、desktop 247 项、shared 413 项、`pnpm check` 全绿。
- 链接：[方案](../plan/archive/v4/v4.5/README.md) · [总结](../plan/archive/v4/v4.5/version-summary.md) · [发行说明](../plan/archive/v4/v4.5/release-notes.md) · [博客](../../blog/archive/v4/v4.5/)

### v4.4 背景与壁纸

- 交付：内置视频与壁纸、桌面端本地图片/视频、`wallpaper-pack` 能力包；舞台与小剧场、主窗口、桌宠窗三处独立配置；零迁移，安装包 272.57 MB（SHA256 `da3cd2de…ccbda0c`）。
- 链接：[方案](../plan/archive/v4/v4.4/README.md) · [总结](../plan/archive/v4/v4.4/version-summary.md) · [发行说明](../plan/archive/v4/v4.4/release-notes.md) · [博客](../../blog/archive/v4/v4.4/)

### v4.3 内容与资产收口

- 交付：资产体积预算与声明式 `scene-pack` / `prop-pack`；音频输出设备选择、工具描述符统一与 provider 能力元数据；零迁移，安装包 264.84 MB（SHA256 `5542f907…9e61f0`）。
- 链接：[方案](../plan/archive/v4/v4.3/README.md) · [总结](../plan/archive/v4/v4.3/version-summary.md) · [发行说明](../plan/archive/v4/v4.3/release-notes.md) · [博客](../../blog/archive/v4/v4.3/)

### v4.2 统一音频导演

- 交付：浏览器侧 AudioDirector 单例，优先级 voice > theater-bgm > music > sfx；语音期间背景乐压到 35%，全局静音同步，首次手势统一解锁；零迁移，只发源码不构建 exe；验证 9 包 728 文件 4147 项通过、`pnpm check` 全绿。
- 链接：[方案](../plan/archive/v4/v4.2/README.md) · [总结](../plan/archive/v4/v4.2/version-summary.md) · [发行说明](../plan/archive/v4/v4.2/release-notes.md) · [博客](../../blog/archive/v4/v4.2/)

### v4.1 陪伴质量可回放、性能预算可门禁

- 交付：决策历史上限 20 → 50，打分与排序契约下沉 `@wbfm/shared/script`；离线回放最近决策并跑 12 组上下文矩阵；`pet-longrun` 补 p50/长任务/资源计数与 10 分钟短跑门禁；零迁移，`LATEST_SCHEMA_VERSION = 51`。
- 链接：[方案](../plan/archive/v4/v4.1/README.md) · [总结](../plan/archive/v4/v4.1/version-summary.md) · [发行说明](../plan/archive/v4/v4.1/release-notes.md) · [博客](../../blog/archive/v4/v4.1/)

### v4.0 平台化一期：依赖拓扑、内容包与发布校验

- 交付：manifest 增加 `coreVersion` 与依赖环检测、动效契约抽成内部 motion 包、新增 `motion-pack` 能力类型、安装后生成内容快照、发布产物补 `SHA256SUMS` 与 `build-info.json`；验证 9 包 719 文件 4115 项通过、`pnpm check` 全绿、安装包 264.58 MB 且校验清单复核通过。
- 链接：[方案](../plan/archive/v4/v4.0/README.md) · [总结](../plan/archive/v4/v4.0/version-summary.md) · [发行说明](../plan/archive/v4/v4.0/release-notes.md) · [博客](../../blog/archive/v4/v4.0/)

### v3.1 可插拔前置：能力/provider 注册表与动效内容注入

- 交付：六类能力 effect 改为 handler 注册表、provider 改为 protocol → factory 表、动效运行时接受 `MotionContent` 快照，默认内容 golden 零差异；托盘/菜单/舞台内入口补齐双向切换；零迁移，备份 schema 9 不变；验证 core 57、ai 5、web 动效/剧本 215、web 舞台 65、desktop 20 项，`pnpm check` 全绿。
- 链接：[方案](../plan/archive/v3/v3.1/README.md) · [总结](../plan/archive/v3/v3.1/version-summary.md) · [发行说明](../plan/archive/v3/v3.1/release-notes.md) · [博客](../../blog/archive/v3/v3.1/)

### v3.0 肥鱼计划——会记住你的桌面鲸鱼娘

- 交付：原创白鲸娘「雪团」进入内置 VRM 表；剧本引擎（Scene/Beat/Cue + `ScriptDirector` 冷却/打断/门控）、剧情状态机与 LLM 生成队列、Utility 决策主动播放、`/stage?stage=play` 三席小剧场与剧情分享卡 PNG；零迁移，备份 schema 9 不变；验证单测 62 项 + `check:scenes` 37 项、真机小剧场与 PNG 导出通过。
- 链接：[方案](../plan/archive/v3/v3.0/README.md) · [总结](../plan/archive/v3/v3.0/version-summary.md) · [发行说明](../plan/archive/v3/v3.0/release-notes.md) · [博客](../../blog/archive/v3/v3.0/)

### v2.35 回归修复与朗读（补合 v2.25 分支）

- 交付：把从未合入 main 的 v2.25 分支整条合入，修掉全屏舞台拖动后动画失速（`autoUpdate` setter 不去重）与引用超 3 条不折叠；会话下栏加朗读入口（去 Markdown、跳过代码块、超 2000 字按句分块）；带回 PTT 识别入草稿 + 模型润色、SearXNG 自动探测；零迁移，备份 schema 9 不变。
- 链接：[发行说明](./archive/v2/v2.35.0-release-notes.md) · [发版分支纪律](../development.md)

### v2.34 备份可续——增量归档与链式恢复

- 交付：全量基线改 keyset 分页并记录真实消息数、超 500MB 显式失败；manifest 升 v9 增加 `archiveId/kind/chainId/sequence/parentArchiveId/startedAt`；前端按链预检、服务端用 `meta` 校验顺序并逐段恢复聚合核对；零迁移，备份 schema 8 → 9，merge commit `46518d65`。
- 链接：[方案](../plan/archive/v2/v2.34/README.md) · [发行说明](./archive/v2/v2.34.0-release-notes.md) · [博客](../../blog/archive/v2/v2.34/)

### v2.32–v2.33 数据携带与备份托付（统一 tag v2.33.0）

- 交付：v2.32 把恢复预检抽成只读 API 并前置、备份 schema v8 补协作运行与交接、产物多选打包 tar.gz + manifest、存储分项占用与孤儿附件回收（移入 `.trash` 保留 7 天）；v2.33 增加 `WBFM-ENC1` 密码加密（scrypt + AES-256-GCM）、`attachment_refs` 引用计数与导出/恢复核对；v2.32 schema 50 不变，v2.33 迁移 v051 → 51，merge commit `b03f2453`。
- 链接：[v2.32 方案](../plan/archive/v2/v2.32/README.md) · [v2.33 方案](../plan/archive/v2/v2.33/README.md) · [发行说明](./archive/v2/v2.33-release-notes.md) · [博客](../../blog/archive/v2/v2.33/)

### v2.31 记忆成图——关系边、一跳召回与空闲整理

- 交付：迁移新增 `memory_edges` 只记可解释来源关系；召回对最高分种子扩一跳（最多 2 条、总数仍为 3）；空闲整理做同义主体归一、重复归档与悬空边清理；迁移 v050 → 50，merge commit `45cf1fdb`；验证 `pnpm memory:eval` hit@3 `0.875`、邻居 4/4、平均召回 `0.48ms`（16 条用例）。
- 链接：[方案](../plan/archive/v2/v2.31/README.md) · [发行说明](./archive/v2/v2.31-release-notes.md) · [博客](../../blog/archive/v2/v2.31/)

### v2.30 能力补齐——能力可见、审批可读与内容包/产物收口

- 交付：只读 `capability_list`（最多 30 条、支持 kind/status 过滤）；审批框可选 `details`；内容包更新检查接口（10 秒超时、失败降级 `unavailable`）；单轮产物上限 6 个 / 8MB；安装审计带 `catalogId@version`；零迁移、schema 49，merge commit `8c580ab5`。
- 链接：[方案](../plan/archive/v2/v2.30/README.md) · [发行说明](./archive/v2/v2.30-release-notes.md) · [博客](../../blog/archive/v2/v2.30/)

### v2.29 文档可信——存量重解析、质量标记与低质收口

- 交付：迁移增加 `documents.parse_version` 并回填、列表显示「待重建」；进程内串行批量重解析（可暂停/继续/取消、失败隔离）；置信度低于 0.75 的表格分片降级为文本；关系检索 1–3 跳 / 4–24 条边可配；迁移 v049 → 49，Release workflow `42516046548`，安装包 206.55 MB。
- 链接：[方案](../plan/archive/v2/v2.29/README.md) · [发行说明](./archive/v2/v2.29-release-notes.md) · [博客](../../blog/archive/v2/v2.29/)

### v2.28 记忆可管——统计前端、审计轮转与约束撤销

- 交付：设置页记忆统计卡（被取代比例、零召回率、纠正次数 + 最近 5 条审计）；过期审计按 `action + actor` 聚合后删除（默认 90 天，可 30/90/180/永久）；实时约束写入提前到 `done` 帧并可内联撤销；迁移 v048 → 48，随 v2.29.0 发布；验证 hit@3 `0.833`、零召回率 `0.00`、平均召回 `0.49ms`（12 条用例）。
- 链接：[方案](../plan/archive/v2/v2.28/README.md) · [发行说明](./archive/v2/v2.28-release-notes.md) · [博客](../../blog/archive/v2/v2.28/)

### v2.27 答得可查——行内引用角标、来源定位与回合运行摘要

- 交付：装配层统一 `citeIndex`（1 起），正文角标可点并定位来源卡与文档查看器；来源按文档/网页分组；补回合运行摘要；`fetch_webpage` 连续失败改用搜索摘要成文；零迁移、schema 47，Release workflow `42503470593`、main CI `42503461951`、merge commit `e20e698c`、安装包 206.47 MB。
- 链接：[方案](../plan/archive/v2/v2.27/README.md) · [发行说明](./archive/v2/v2.27-release-notes.md) · [博客](../../blog/archive/v2/v2.27/)

### v2.26 记得久、说得清——双时态记忆、混合召回与上下文分层压缩

- 交付：双时态事实与窄规则实时置顶；同 `subject_key` 冲突由纯函数决定 create/merge/supersede；召回向量与 FTS 各取 20 条按 0.55/0.20/0.15/0.10 融合；摘要输出结构化 JSON 并做数字/日期保真；新增 `GET /api/memories/stats`；迁移 v046 / v047 → 47，PR #8、merge commit `cac3d295`、Release workflow `42483410458`、安装包 206.44 MB。
- 链接：[方案](../plan/archive/v2/v2.26/README.md) · [发行说明](./archive/v2/v2.26-release-notes.md) · [博客](../../blog/archive/v2/v2.26/)

### v2.23–v2.24 质感升级与工具体验（tag v2.23.0 / v2.24.0）

- 交付：v2.23 五套主题补齐三级表面/三档阴影/动效令牌、消息流重排、常驻托盘；v2.24 工具过程收成可折叠时间线（成功/失败/被拒绝/已熔断四态）与五相位，14 个精选 MCP 服务器、OAuth 2.1 + PKCE，联网搜索新增 Brave / Tavily；两版均无迁移、schema 45；v2.23 Release `42227712390`、安装包 206.19 MB。
- 链接：[v2.23 方案](../plan/archive/v2/v2.23/README.md) · [v2.24 方案](../plan/archive/v2/v2.24/README.md) · [v2.24 说明](./archive/v2/v2.24-release-notes.md) · [博客](../../blog/archive/v2/v2.24/)

### v2.21–v2.22 并行分支与收口（tag v2.21.0 / v2.22.0，含 v2.22.1、v2.22.2 热修）

- 交付：v2.21 做用户自由派生的父子会话、结构化回传、四项上限与分支车道；v2.22 只收口（分支事件纳入备份、终态回传补齐、失败重试、运行中预算熔断、`waiting` 语义），v2.22.1 修 CI 包管理器识别导致漏收依赖，v2.22.2 把同类风险堵进流水线；v2.21 迁移 `v045-conversation-branches` → 45；验证：v2.21 Release `41791500288`、PR #6、merge `08054bc6`，单测 3153、Web e2e 141/141、安装包 201.85 MB；v2.22 Release `41851904951`、PR #7、merge `4c6d656f`、安装包 201.88 MB；热修 205.40 / 205.57 MB。
- 链接：[v2.21 方案](../plan/archive/v2/v2.21/README.md) · [v2.22 方案](../plan/archive/v2/v2.22/README.md) · [v2.22.1](./archive/v2/v2.22.1-release-notes.md) · [v2.22.2](./archive/v2/v2.22.2-release-notes.md)

### v2.20 看得见、分得清——过程图、光线与阶段化会话

- 交付：RunGraph 五域投影与只读 API、聊天右侧 + `/timeline` 图谱、按设计重写的 Light UI、`meeting` scope；1–8 阶段计划与会话级模型切换；迁移 `v044-stage-plan` → 44，Release `41735043732`、PR #5、merge `4c3b4c06`，单测 3122、Web e2e 140/140、安装包 200.54 MB。
- 链接：[方案](../plan/archive/v2/v2.20/README.md) · [总结](./archive/v2/v2.20-release-summary.md) · [发行说明](./archive/v2/v2.20-release-notes.md) · [博客](../../blog/archive/v2/v2.20/)

### v2.19 看得懂文档——深度解析与可信 RAG

- 交付：结构解析/持久化/结构分块与页段引用；表格问答、跨文档对比与结构面板；实体关系多跳检索、扫描表格增强与评测红队；迁移 `v043-document-structure` → 43，Release `41496492744`、PR #4、merge `5f562d2`，单测 3067、Web e2e 139/139、安装包 200.32 MB。
- 链接：[方案](../plan/archive/v2/v2.19/README.md) · [总结](./archive/v2/v2.19-release-summary.md) · [发行说明](./archive/v2/v2.19-release-notes.md) · [博客](../../blog/archive/v2/v2.19/)

### v2.17–v2.18 可连通与可交付（tag v2.17.0 / v2.18.0）

- 交付：v2.17 厂商 registry + 多策略模型发现 + 连接测试三态、内置 `web_search` / `fetch_webpage`、能力目录与 `capability_search` / `capability_install`（经审批安装，PR #2、merge `1d542d2`）；v2.18 产物文件管道 + 10 类结构化图表 + SVG/PNG 导出、内容包与证据元数据（PR #3）；两版皆零迁移、schema 42；验证：v2.17 Release `41375661027`、main CI `41374622885` / `41375107131` / `41375645579`、单测 2922、安装包 193.40 MB；v2.18 Release `41403197983`、单测 2980、安装包 194.37 MB。
- 链接：[v2.17 方案](../plan/archive/v2/v2.17/README.md) · [v2.18 方案](../plan/archive/v2/v2.18/README.md) · [v2.18 说明](./archive/v2/v2.18-release-notes.md) · [博客](../../blog/archive/v2/v2.18/)

### v2.15–v2.16 可运营与可导航（tag v2.15.0 / v2.16.0）

- 交付：v2.15 技能快照清理与占用视图、审计归档与外部锚点、Provider 凭证轮换、工作流版本差异摘要（merge `608e6d8`）；v2.16 目录按能力分区、纯 re-export 入口、可见区触发查询与结构/循环门禁（merge `4be4507`）；两版皆零迁移、schema 42；验证：v2.15 Release `41222344535`、安装包 193.87 MB；v2.16 Release `41312037393`、单测 2882、安装包 193.34 MB；直接文件 ≥20 的目录 24 → 12（目标 ≤10，P1 不阻塞）。
- 链接：[v2.15 方案](../plan/archive/v2/v2.15/README.md) · [v2.16 方案](../plan/archive/v2/v2.16/README.md) · [v2.16 说明](./archive/v2/v2.16-release-notes.md) · [博客](../../blog/archive/v2/v2.16/)

### v2.13–v2.14 可治理与可维护（tag v2.13.0 / v2.14.0）

- 交付：v2.13 五档权限模式与工作目录、策略即代码（deny wins）、审批绑定具体操作、哈希链审计账本、定时 Agent 与隔离网页会话（迁移 v041，merge `7d5baee`）；v2.14 技能版本化与回退、工作流生产版本、能力包降级/修复、运行记录下钻与一键诊断包（迁移 v042，merge `a49c904`）；验证：v2.13 Release `41169841353`、安装包 193.61 MB；v2.14 Release `41190018523`、安装包 193.73 MB。
- 链接：[v2.13 方案](../plan/archive/v2/v2.13/README.md) · [v2.14 方案](../plan/archive/v2/v2.14/README.md) · [v2.14 说明](./archive/v2/v2.14-release-notes.md) · [博客](../../blog/archive/v2/v2.14/)

### v2.11–v2.12 可扩展 II/III（tag v2.11.0 / v2.12.0）

- 交付：v2.11 六类 effect 全部接通并落地本地 CLI 外部代理（默认关、逐次审批、证据可查，merge `3c3155d`，跨平台单测修复 `4801b44` / `79c30ff`）；v2.12 做能力包收口——Ed25519 清单签名与本地信任库、同 id 原地升级与失败回滚、按需健康自检与孤儿目录清理（merge `75e0a7c`）；两版皆零迁移、schema 仍 v040；验证：v2.11 Release `40924090724`、安装包 192.49 MB；v2.12 Release `41034765172`、安装包 192.62 MB、Web e2e 125/125。
- 链接：[v2.11 方案](../plan/archive/v2/v2.11/README.md) · [v2.12 方案](../plan/archive/v2/v2.12/README.md) · [v2.12 说明](./archive/v2/v2.12-release-notes.md) · [博客](../../blog/archive/v2/v2.12/)

### v2.7–v2.10 会汇报、会计划、可复盘、可扩展（统一 tag v2.10.0）

- 交付：v2.7 统一 WorkSignal、桌宠工作态与审批注意力中心；v2.8 服务端持久作业、目标/计划/待办与定时跟进；v2.9 追加式事件日志、全局检索、导出与上下文治理；v2.10 能力包与外部代理接口缝；验证：Release `40812074231`、main CI `40812062412`、merge `b2e7a6b`，Web e2e 120/120、桌面冒烟 10/11、安装包 191.1 MB。
- 链接：[路线](../plan/archive/v2/v2.7-v2.10/README.md) · [总结](./archive/v2/v2.10-release-summary.md) · [发行说明](./archive/v2/v2.10-release-notes-en.md) · [博客](../../blog/archive/v2/v2.10/)

### v2.5–v2.6 稳固底座与会沉淀（tag v2.5.0 / v2.6.0）

- 交付：v2.5 升级 Next 14.2.35 → 15.5.28（修两个 critical RCE）、React 18.3.1 → 19.3.1、Electron 31.7.7 → 44.9.3；v2.6 做会议结论与行动项（可转提醒/Flow）、记忆溯源、Electron 45 平台续航，P1 补截图粘贴引导、运行报告与桌面性能基线脚本；验证：v2.5 Next/Electron 公告 0、Web e2e 109/109、桌面 e2e 11/11、自动更新检测通过；v2.6 Release `40659351830`、Web e2e 112/112、桌面 e2e 11/11、真机 2.5.0 → 2.6.0 覆盖升级通过。
- 链接：[v2.5 方案](../plan/archive/v2/v2.5/README.md) · [安全基线](../plan/archive/v2/v2.5/01-安全基线与升级矩阵.md) · [v2.6 方案](../plan/archive/v2/v2.6/README.md) · [博客](../../blog/archive/v2/v2.6/)

### v2.3–v2.4 用起来顺手到装完即用（v2.3 随 v2.4.0 发布）

- 交付：v2.3 把 Radix Select 组合成组件、`NumberInput` 统一数值输入（26 文件 / 42 处迁移）、侧栏 <768px 自动折叠、模板与 MCP 预置扩充；v2.4 交付零配置首启（演示模式、Ollama 探测、TTFV ≤60s）、15 条模板统一入口、语音双入口一键开启、`assistants.skill_names` v034 能力摘要与统一失败诊断；验证：`pnpm check` 通过、8 包单测全绿（web 104 文件 / 555 例）、e2e 109 例；Windows 流水线 run `39728401705`、安装包 139.29 MB；v2.3 以 `--no-ff` 合入 main `973a34d`，未 bump/tag。
- 链接：[v2.4 方案](../plan/archive/v2/v2.4-product-comparison/README.md) · [v2.3 方案](../plan/archive/v2/v2.3/README.md) · [总结](./archive/v2/v2.4-release-summary.md) · [博客](../../blog/archive/v2/v2.4/)

### v2.0–v2.2 有羁绊、会动、有手感（tag v2.0.0 / v2.1.0 / v2.2.0）

- 交付：v2.0 关系四档双轴演算、六个共同里程碑、主动感知边沿信号、VRM 第二渲染后端（v030）、`.wbfm-pack` 生态（v031）、关系报告与备份 schema v6；v2.1 VRMA 待机动作导入（v032）、动作池与 3–60s 轮播、点击触发与动作池取景采样；v2.2 动作段调度（A/B/C）、状态驱动待机、拖拽物理与手势、交互动画图三阶段与事件链接线；验证：v2.0 集成 12/12、CI e2e 87/87、225 文件 +12989/-295；v2.1 typecheck 14/14、单测 14 包全绿、行数门禁违规 4 → 0；v2.2 `pnpm check` 14/14、`pnpm test` 8/8（web 94 文件 / 496 例、shared 314、core 1082）。
- 链接：[v2.0 方案](../plan/archive/v2/v2.0/README.md) · [v2.2 方案](../plan/archive/v2/v2.2/README.md) · [v2.2 总结](./archive/v2/v2.2-release-summary.md) · [博客](../../blog/archive/v2/v2.2/)

### v1.6–v1.7 有情绪的陪伴与有仪式感的陪伴（tag v1.6.0 / v1.7.0）

- 交付：v1.6 心情三变量 + 关系两变量、尾块情绪协议（zod 回落 + 中文关键词保底）、融合表情与久别迎接（8h/24h/72h）、备份新增 emotion 轨；v1.7 声明式事件引擎（8 类白名单 step + FIFO 导演三锁 + 8 个内置剧本）、角色化提醒、自定义短语触发器（v025）、人格权重 4 列（v024）与打扰率统计；验证：v1.6 e2e 46/46、真机 qwen2.5vl:7b 协议 3/3 合法零泄漏、131 文件 +7034/-206；v1.7 typecheck 14/14、单测 322 文件 2007 用例、CI e2e 50/50、196 文件 +12005/-245。
- 链接：[v1.6 分册](../plan/archive/v1/v1.6-v2.0/v1.6-情绪内核与桌宠交互.md) · [v1.7 分册](../plan/archive/v1/v1.6-v2.0/v1.7-事件演出与主动关怀.md) · [v1.7 总结](./archive/v1/v1.7-release-summary.md)

### v1.4–v1.5 会分工与真机打磨（v1.4 tag v1.4.0；v1.5 无 tag）

- 交付：v1.4 固定 Planner/Executor/Reviewer 三角色与结构化 Handoff（v019）、泛化 task-loop、Flow 新增 agent 节点、角色泳道与三重预算硬上限、agent eval golden；v1.5 多库联合检索、弱模型协作收敛、双语系统轨迹与语音/竞态热修；验证：v1.4 check 14/14、单测 1663、e2e 43/43、eval 四态 33 例全绿、144 文件 +9238/-202。
- 链接：[v1.4 方案](../plan/archive/v1/v1.4/README.md) · [v1.4 总结](./archive/v1/v1.4-release-summary.md) · [v1.5 总结](./archive/v1/v1.5-release-summary.md)

### v1.2–v1.3 正式发布打磨与知识变厚（v1.2 tag v1.2.0；v1.3 无 tag）

- 交付：v1.2 NSIS 安装器（许可页/双语/程序组/卸载数据两态）、签名双态与 Windows 标签发布流水线、深色模式完检、a11y pass、自研 i18n 中英双语、首启向导与帮助中心；v1.3 chunk 页段坐标 + FTS5（CJK uni-gram）、向量/FTS 双路 RRF(k=60) 混合检索与规则重排、无模型知识编译器、语句级引用、冲突/重复治理与后台编译队列；验证：v1.3 check 14/14、单测 243 文件 1452 用例、e2e 37/37，merge `87a8978`，热修 `18461de` / `13d9b35`。
- 链接：[v1.2 方案](../plan/archive/v1/v1.2/README.md) · [v1.3 方案](../plan/archive/v1/v1.3/README.md) · [v1.3 说明](./archive/v1/v1.3-release-notes-en.md)

### v1.0–v1.1 会说话的桌面伙伴与内部加固（tag v1.0.0 / v1.1.0）

- 交付：v1.0 本地 sherpa-onnx ASR/TTS（离线）、流式语音对话与可打断、Live2D 形象（口型/表情）、透明置顶鼠标穿透桌宠窗与空闲主动搭话；v1.1 零新功能，做分层依赖 ESLint 硬门禁、工具结果中央压缩（双视图）、热点文件拆分（≥260 文件 28→0）、barrel 域子路径化（954 成员）、SSE 契约机械派生、eval 平台化与覆盖率分级门禁；验证：v1.0 封版合并 `b7480e7`；v1.1 基线 `b7480e7`、合入 `72794ee`、封版 `65e184a`，随封版修两个 cipher 真机热修。
- 链接：[v1.0 方案](../plan/archive/v1/v1.0/README.md) · [v1.1 方案](../plan/archive/v1/v1.1/README.md) · [v1.1 总结](./archive/v1/v1.1-release-summary.md)

### v0.8–v0.9 Flow Studio 与 Flow Serving（tag v0.8.0 / v0.9.0）

- 交付：v0.8 可视化工作流 DAG（7 节点、试运行、发布为对话工具）；v0.9 队列/事件总线/崩溃恢复、本地 HTTP API、MCP Server（HTTP/stdio 双承载）、无人值守策略门控与运行记录重放。
- 链接：[v0.8 方案](./archive/v0/v0.8-flow-studio.md) · [v0.9 方案](./archive/v0/v0.9-flow-serving.md) · [v0.9 总结](./archive/v0/v0.9-release-summary.md) · [博客](../../blog/archive/v0/v0.9/)

### v0.5–v0.7 记得住、会接活、看得见（tag v0.5.0 / v0.6.0 / v0.7.0）

- 交付：v0.5 长期记忆（提取/去重/检索注入）+ token 预算与递归摘要压缩 + 记忆管理 UI；v0.6 MCP 客户端（stdio + HTTP）+ 权限分级与人工确认 + 本地声明式技能包 + 工具可观测性/熔断/调试台；v0.7 桌面 Agent 与 Playwright MCP 评估。
- 链接：[v0.5 方案](./archive/v0/v0.5-memory-and-context.md) · [v0.6 方案](./archive/v0/v0.6-skills-and-mcp.md) · [v0.7 方案](./archive/v0/v0.7-computer-agent.md) · [博客](../../blog/archive/v0/v0.7/)

### v0.1–v0.4 从闭环到数据随身（tag v0.1 / v0.2 / v0.3.0；v0.4 无 tag）

- 交付：v0.1 一个人可用的私人 AI 工作台最小完整闭环；v0.2 工具调用链（schema 注册 → tool_calls 解析 → result 回传）+ Ollama 本地模型 + 消息重生成；v0.3 视觉对话 + Office 三格式解析 + 网页剪藏入库；v0.4 备份恢复（四轨 tar.gz + 合并式恢复）、对话分享（Markdown/单文件 HTML）、桌面自动更新、Ctrl+K 命令面板与图片型 PDF OCR 兜底。
- 链接：[v0.2 方案](./archive/v0/v0.2-tool-calling-and-ollama.md) · [v0.3 方案](./archive/v0/v0.3-multimodal-and-rich-docs.md) · [v0.4 方案](./archive/v0/v0.4-data-portability-and-updates.md) · [博客](../../blog/archive/v0/v0.3/)

## 候选与排期

- `candidates/`：未排期候选，按创建顺序编号 `NN-slug.md`，只写问题、现状、可选方案与风险，登记在 [候选索引](./candidates/README.md)。
- `scheduled/`：已排期归档，命名 `vX.Y-NN-slug.md`，保留来源方案以便追溯立项原因，登记在 [已排期索引](./scheduled/README.md)；正式方案正文写 `docs/plan/vX.Y/`。

**永久关闭的长期挂账**（经 v2.31 立项盘点确认，不再逐版重复登记）：记忆社区聚类与主题簇摘要、线上评测看板与服务端定时评测、跨设备云同步、能力自动安装、第三方本地 ZIP 能力目录、内容包自动更新与差异合并、LLM 关系抽取与指代消解、单元格级表格编辑与版本回滚、启动时自动全库重解析。理由分别是：不可解释/不可验收、与本地优先冲突、供应链与审批模型不允许静默变更、需要独立评测集且已有规则路径。

## 远期版本展望

当前已规划的近期顺序为 **v7.1 会议故事回忆 → v7.2 会议可靠性 → v7.3 统一知识/只读工具垂直试点**，详见 [v7.1 起的迭代规划](./next-versions-plan.md#11-v71-起的迭代规划2026-12-09)。剧场自动引用故事线、跨窗口同一会话、后台定时回顾、自动写长期记忆、ASR/全双工讨论与统一 3D 世界仍是后置方向，不视为已承诺版本。原「v0.8+ 团队协作」「v0.9+ 知识变厚」「v1.0–v1.4」「v1.8–v2.0 陪伴化后半程」均已交付或被后续版本覆盖；新的未排期方向先落成候选，见 [`candidates/`](./candidates/README.md)。

## 版本方案文档标准结构

后续版本方案统一按此结构撰写，保证可评审、可回溯：

1. **版本主题与目标**（一句话价值主张 + 成功指标）
2. **现状与痛点**（基于上一版本真实使用反馈）
3. **功能清单**（P0 必做 / P1 争取 / P2 留白，每条含用户故事、验收标准、技术要点、工作量）
4. **架构影响**（改动哪些包、数据模型迁移、接口变更）
5. **里程碑拆分**（可独立验收的垂直切片）
6. **风险与取舍**
7. **Non-Goals（本版本明确不做）**
