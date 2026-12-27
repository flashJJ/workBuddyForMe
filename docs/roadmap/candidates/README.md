# 候选方案（未排期）

> 未进入版本排期的候选方案放这里，按创建顺序编号：`NN-slug.md`（NN 为两位数字）。

## 规则

1. 候选只写「问题、现状证据、可选方案、风险、待决策」，不写实施记录。
2. 编号只增不复用；一个候选一个文件，避免多主题塞进同一篇。
3. 一旦进入版本排期：
   - `git mv candidates/NN-slug.md scheduled/vX.Y-NN-slug.md`；
   - 在 [scheduled/README.md](../scheduled/README.md) 登记版本、状态与正式方案链接；
   - 在 [roadmap README](../README.md) 的版本索引/规划中区块登记。
4. 正式版本方案正文放 `docs/plan/vX.Y/`，候选文件保留为来源方案，不复制正文。

## 当前候选

| 编号 | 候选 | 状态 | 说明 |
|---|---|---|---|
| 19 | [桌面空间陪伴、目标接近与授权交互](./19-desktop-spatial-presence-agent.md) | 已拆分 v7.7–v7.11；v7.11 于 2026-12-21 发布收口（v7.11.0 私库 tag），候选其余未排期 | 360° 注意力、程序化步态判伪、底部漫游、只读目标观察、授权桌面任务与窗口边缘栖居；含 Windows-MCP/Tools3000 准入和 v7.7–v7.11 拆分。v7.11 仅交付显式拖拽的置顶窗口视觉附着（默认关闭、无自主寻窗；见 Task 5 验收与决策 与 [发行说明](../scheduled/v7.11.0-window-edge-perching.md)）。 |

> 候选 20「验收补证、工程债首批与桌宠尺寸/窗口修复」已于 2026-12-22 排期 v7.22，并随 `v7.22.0` 发布（2026-12-23；[来源方案](../scheduled/v7.22-20-acceptance-debt-and-pet-sizing.md) · 正式方案），不再列于未排期表。
>
> 候选 26「冗余代码与结构治理整改计划」已于 2026-12-26 排期 v7.35（整改先行；[来源方案](../scheduled/v7.35-26-code-redundancy-and-structure-cleanup.md) · [v7.35 计划](../../plan/v7.35/README.md)），不再列于未排期表。
>
> 候选 21–25（来自 550W-MOSS-Live 代码调研 P0 借鉴项）已于 2026-12-26 直接排期并归档至 `scheduled/`，未在 `candidates/` 保留未排期副本；因 v7.35 整改前置，整体顺延一版：21/22 → v7.36（[21](../scheduled/v7.36-21-evidence-based-completion.md) · [22](../scheduled/v7.36-22-session-capability-binding.md)）；23/24/25 → v7.37（[23](../scheduled/v7.37-23-unified-task-control-intents.md) · [24](../scheduled/v7.37-24-active-run-progress-block.md) · [25](../scheduled/v7.37-25-persona-task-ownership.md)）。
>
> 候选 27–29（550W-MOSS-Live 代码调研 P1 借鉴项 K8/K7/K9）已于 2026-12-26 直接排期至 v7.38 并实现（待发布）：[27](../scheduled/v7.38-27-approval-gesture-binding.md)（审批确认手势绑定）· [28](../scheduled/v7.38-28-loopback-and-window-boundary.md)（本地回环服务与桌面窗口边界加固）· [29](../scheduled/v7.38-29-isolated-browser-hardening.md)（隔离浏览器私密字段、凭据 URL 与动作复核）。
>
> 候选 30–32（550W-MOSS-Live 代码调研最后三项 P1 借鉴项 K5/K6/K12）已于 2026-12-26 直接排期至 v7.39 并实现（待发布）：[30](../scheduled/v7.39-30-desktop-mode-and-ownership.md)（三模式状态机与桌面让出）· [31](../scheduled/v7.39-31-standby-privacy-gate.md)（待机隐私门与静默待机可见化）· [32](../scheduled/v7.39-32-owned-stop-cleanup.md)（按所有权停止清理与重载恢复边界）。
>
> 候选 33「项目化对话布局（方案 A：Project 实体、会话归属与项目分组侧栏）」已于 2026-12-26 排期至 v7.40 并完成 M0–M4（待发布）：[v7.40-33](../scheduled/v7.40-33-project-workspace-layout.md) · [v7.40 方案](../../plan/v7.40/README.md)。
>
> 候选 34「项目成册·深化（侧栏运行态与交互、历史会话批量归入、全局搜索按项目）」已于 2026-12-26 排期至 v7.41 并完成 M0–M3（待发布）：[v7.41-34](../scheduled/v7.41-34-project-workspace-deepening.md) · [v7.41 方案](../../plan/v7.41/README.md)。
>
> 候选 35「项目工作目录绑定（显式绑定、上下文可见与零授权边界）」已于 2026-12-26 排期至 v7.42 并完成 M0–M3（待发布）：[v7.42-35](../scheduled/v7.42-35-project-working-directory.md) · [v7.42 方案](../../plan/v7.42/README.md)。
>
> 候选 36「项目智能归类（AI 只读建议、显式采纳与新建草稿）」已于 2026-12-27 排期至 v7.43 并完成 M0–M3（待发布）：[v7.43-36](../scheduled/v7.43-36-project-ai-suggestion.md) · [v7.43 方案](../../plan/v7.43/README.md)。
>
> 候选 37「项目模板（内置预设与新建表单预填）」已于 2026-12-27 排期至 v7.44 并完成 M0–M1（待发布）：[v7.44-37](../scheduled/v7.44-37-project-templates.md) · [v7.44 方案](../../plan/v7.44/README.md)。
>
> 候选 38「项目概览（只读工作台与上下文聚合）」已于 2026-12-27 排期至 v7.45 并完成 M0–M1（待发布）：[v7.45-38](../scheduled/v7.45-38-project-overview.md) · [v7.45 方案](../../plan/v7.45/README.md)。
>
> 候选 39「工作目录 V2（只读顶层条目预览）」已于 2026-12-27 排期至 v7.46 并完成 M0–M1（待发布）：[v7.46-39](../scheduled/v7.46-39-working-directory-preview.md) · [v7.46 方案](../../plan/v7.46/README.md)。
>
> 候选 40「批量项目建议（未分组会话只读建议清单）」已于 2026-12-27 排期至 v7.47 并完成 M0–M1（待发布）：[v7.47-40](../scheduled/v7.47-40-batch-project-suggestions.md) · [v7.47 方案](../../plan/v7.47/README.md)。
>
> 候选 41「热点文件清零（5 个 260+ 预警文件行为保持拆分）」已于 2026-12-27 排期至 v7.48 并完成 M0–M1（待发布）：[v7.48-41](../scheduled/v7.48-41-hotspot-file-splitting.md) · [v7.48 方案](../../plan/v7.48/README.md)。
>
> 候选 42「工作目录 V3（显式勾选导入知识库）」已于 2026-12-27 排期至 v7.49 并完成 M0–M1（待发布）：[v7.49-42](../scheduled/v7.49-42-working-directory-knowledge-import.md) · [v7.49 方案](../../plan/v7.49/README.md)。
>
> 候选 43「工作目录 V4（顶层文本文件只读预览）」已于 2026-12-27 排期至 v7.50 并完成 M0–M1（待发布）：[v7.50-43](../scheduled/v7.50-43-working-directory-file-preview.md) · [v7.50 方案](../../plan/v7.50/README.md)。
>
> 候选 44–47 已于 2026-12-27 排期为收敛治理四连版本 v7.52–v7.55（待开工；含全局默认层/三态继承/有效能力视图建议）：[收敛审计](../convergence-audit-v7.52-v7.55.md) · [v7.52-44](../scheduled/v7.52-44-effective-context-convergence.md) · [v7.53-45](../scheduled/v7.53-45-capability-scope-effective-view.md) · [v7.54-46](../scheduled/v7.54-46-multi-context-contract.md) · [v7.55-47](../scheduled/v7.55-47-binding-lifecycle-convergence.md)。
>
> 交互层竞品调研：[Grok Bot / OpenAI Dots 交互层结构调研与借鉴](../competitor-interaction-layer-2026-12.md)。
>
> 候选 48–50 已于 2026-12-27 排期为 WBFM Ops 控制面三连版本 v7.56–v7.58（排在 v7.52–v7.55 收敛之后）：[v7.56-48](../scheduled/v7.56-48-wbfm-ops-control-plane.md) · [v7.57-49](../scheduled/v7.57-49-wbfm-ops-safe-write.md) · [v7.58-50](../scheduled/v7.58-50-wbfm-ops-config-composite.md)。

## 已排期版本

候选 15–18 均已移入 `scheduled/`：15 对应 v7.3 会议级知识/只读工具，16 对应 v7.4 待机自然度，17 对应 v7.5 locomotion M0，18 对应 v7.6 桌面漫游决策门。逐角色完整能力矩阵和独立模型仍留在 v7.3 的 Non-Goals 与后置方向中，不因候选 15 排期而自动开工。

05（S1 + S3）与 06（方案 A）已随 v3.1.0 发布；09 的校验和部分（方案 A）已排期 v4.0，移至 [v4.0-09](../scheduled/v4.0-09-release-trust-and-update.md)，正式方案见 v4.0 方案。

07（陪伴质量评测 A+B）与 11（性能预算与长跑门禁 A+B）已排期 v4.1，移至 [v4.1-07](../scheduled/v4.1-07-companion-eval-harness.md) 与 [v4.1-11](../scheduled/v4.1-11-perf-budget-and-longrun-gate.md)，正式方案见 v4.1 方案。

10（统一音频导演 B）已排期 v4.2，移至 [v4.2-10](../scheduled/v4.2-10-audio-director.md)，正式方案见 v4.2 方案。

08（资产体积预算 A+B）已排期 v4.3，移至 [v4.3-08](../scheduled/v4.3-08-asset-size-budget.md)，正式方案见 v4.3 方案。12（背景与壁纸）已排期 v4.4，移至 [v4.4-12](../scheduled/v4.4-12-background-wallpaper-video.md)，正式方案见 v4.4 方案。“当前无未排期候选”曾是 v4.3/v4.4 收口时的历史状态；截至 2026-12-10，候选 15 已移入 v7.3 排期，当前未排期表为“暂无”。

v4.0 平台化一期范围：S5 依赖拓扑、06 B 内部 motion 包、`motion-pack`、S6 内容刷新与发布校验。

候选 13「信得过：记忆可确认、可追溯」已排期 v5.5，移至 [v5.5-13](../scheduled/v5.5-13-memory-trust-and-explainability.md)，正式方案见 v5.5 方案。

候选 14「在身边：桌宠输入态陪伴与可集成端点」已排期 v5.6/v5.7，移至 [v5.6-14](../scheduled/v5.6-14-pet-presence.md)，正式方案见 v5.6 方案。


候选 02「数据可带走：备份补全、恢复预检与空间清理」已排期 v2.32，移至 [v2.32-02](../scheduled/v2.32-02-data-portability-and-storage.md)，正式方案见 v2.32 方案。候选 01「记忆图关系边与空闲整理」已排期 v2.31，移至 [v2.31-01](../scheduled/v2.31-01-memory-graph-and-consolidation.md)，社区聚类（方案 B）永久关闭。v2.30 已合入 main 为「能力补齐：能力可见、审批可读与内容包/产物收口」，候选 03 已移至 [v2.30-03](../scheduled/v2.30-03-capability-and-content-pack-completion.md)。v2.29 已发布为「文档可信：存量重解析、质量标记与低质收口」，候选 04 已移至 [v2.29-04](../scheduled/v2.29-04-document-quality.md)。v2.28 已随 v2.29.0 交付为「记忆可管：统计前端、审计轮转与约束撤销」，候选 02 已移至 [v2.28-01](../scheduled/v2.28-01-memory-observability-and-governance.md)。v2.27 已立项为「引用角标、来源定位与回合运行摘要」，来源方案见 [v2.27-01](../scheduled/v2.27-01-citation-and-turn-summary.md)。Lancer 借鉴分析已排期并归档为 [v2.20-01](../scheduled/v2.20-01-lancer-borrowing-analysis.md)，拆分到 v2.20 方案（P0+P1）与 v2.21 方案（P2）；自由分支的来源方案见 [v2.21-01](../scheduled/v2.21-01-free-branch-sessions.md)。

v2.17 的两个来源方案已归档到 [scheduled/](../scheduled/)。v2.18 的五个开源借鉴项已在 能力借鉴分析 中逐项定级：Diagram Design / HowToLiveBetter 已纳入方案；REA / Moli 仅借思路；ArtCraft 不移植，暂不单独建候选。
