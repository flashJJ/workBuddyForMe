# 已排期方案归档

> 已进入版本排期的候选方案放这里，命名：`vX.Y-NN-slug.md`。
> 正式版本方案正文见 `docs/plan/vX.Y/README.md`；本目录只保留来源方案，方便追溯「这个版本为什么立项」。

## 规则

1. 候选编号沿用 `candidates/` 中的 `NN`，排期时在前面加版本号，避免同一候选换号。标题与文件名中的“候选 NN”是**历史来源编号**，不表示当前仍未排期或未开发；当前状态以本目录状态列、`docs/roadmap/README.md` 版本索引和 `docs/plan/vX.Y/` 为准。
2. 一个候选一个文件；多主题合并成一个版本时，保留各自文件并在版本方案中做映射。
3. 版本发布后本目录不删除文件；状态改为「已发布」，并在 [roadmap README](../README.md) 登记。
4. 正式方案、实施记录、验收与发行说明仍放 `docs/plan/vX.Y/` 与 `docs/roadmap/` 根目录，不混入本目录。

## 当前已排期

> v7.12–v7.21 为连续迭代版本（无来源候选文件），已合并随 `v7.21.0` 发布，见 [v7.21.0 发行说明](./v7.21.0-merged-release.md)；v7.22 已随 `v7.22.0` 发布，见 [v7.22.0 发行说明](./v7.22.0-acceptance-debt-and-pet-sizing.md)。

| 编号 | 版本 | 主题 | 状态 | 正式方案 |
|---|---|---|---|---|
| v7.22-20 | v7.22 | 补票与轻装：验收补证、工程债首批与桌宠尺寸/窗口修复 | 已发布（v7.22.0） | [v7.22 方案](../../plan/archive/v7/v7.22/README.md) |
| v2.17-01 | v2.17 | 内置联网工具与能力代理 | 已发布（v2.17.0） | [v2.17 方案](../../plan/archive/v2/v2.17/README.md) |
| v2.17-02 | v2.17 | 多厂商兼容 | 已发布（v2.17.0） | 同上 |
| v2.18-01 | v2.18 | 可交付产物与内容包 | 已发布 | [v2.18 方案](../../plan/archive/v2/v2.18/README.md) |
| v2.19-01 | v2.19 | 深度文档解析与可信 RAG | 已发布 | [v2.19 方案](../../plan/archive/v2/v2.19/README.md) |
| v2.20-01 | v2.20 | Lancer 借鉴：过程可视化与阶段化会话 | 已发布 | [v2.20 方案](../../plan/archive/v2/v2.20/README.md) |
| v2.21-01 | v2.21 | 自由分支会话与回传 | 已发布（v2.21.0） | [v2.21 方案](../../plan/archive/v2/v2.21/README.md) |
| v2.22-01 | v2.22 | 分支会话收口与可靠性加固 | 已发布（v2.22.0） | [v2.22 方案](../../plan/archive/v2/v2.22/README.md) |
| v2.27-01 | v2.27 | 引用角标、来源定位与回合运行摘要 | 已发布（v2.27.0） | [v2.27 方案](../../plan/archive/v2/v2.27/README.md) |
| v2.28-01 | v2.28 | 记忆统计、审计轮转与约束撤销 | 已随 v2.29.0 发布 | [v2.28 方案](../../plan/archive/v2/v2.28/README.md) |
| v2.29-04 | v2.29 | 文档质量收口：存量重解析与低质输入 | 已发布（v2.29.0） | [v2.29 方案](../../plan/archive/v2/v2.29/README.md) |
| v2.30-03 | v2.30 | 能力可见、审批可读与内容包/产物收口 | 已合入 main（v2.30.0） | [v2.30 方案](../../plan/archive/v2/v2.30/README.md) |
| v2.31-01 | v2.31 | 记忆成图：关系边、一跳召回与空闲整理 | 已合入 main（v2.31.0） | [v2.31 方案](../../plan/archive/v2/v2.31/README.md) |
| v2.32-02 | v2.32 | 数据可带走：恢复预检前置、备份补全、产物打包与空间清理 | 已随 v2.33.0 合入 main | [v2.32 方案](../../plan/archive/v2/v2.32/README.md) |
| v2.33-01 | v2.33 | 备份可托付：加密归档、附件引用计数与恢复核对 | 已合入 main（v2.33.0） | [v2.33 方案](../../plan/archive/v2/v2.33/README.md) |
| v2.34-01 | v2.34 | 备份可续：增量归档与链式恢复 | 已合入 main（v2.34.0） | [v2.34 方案](../../plan/archive/v2/v2.34/README.md) |
| v3.1-05 | v3.1 | 能力 effect handler 注册表 + provider 注册表（S1 + S3） | 已随 v3.1.0 发布 | [v3.1 方案](../../plan/archive/v3/v3.1/README.md) |
| v3.1-06 | v3.1 | 动效运行时内容快照注入（方案 A） | 已随 v3.1.0 发布 | 同上 |
| v4.0-09 | v4.0 | 发布校验和与构建信息（方案 A） | 已随 v4.0.0 发布 | [v4.0 方案](../../plan/archive/v4/v4.0/README.md) |
| v4.1-07 | v4.1 | 陪伴质量评测：离线回放 + 场景矩阵（A+B） | 已发布（v4.1.0） | [v4.1 方案](../../plan/archive/v4/v4.1/README.md) |
| v4.1-11 | v4.1 | 性能预算与长跑门禁：4h 基线 + 10 分钟短跑（A+B） | 已发布（v4.1.0） | 同上 |
| v4.2-10 | v4.2 | 统一音频导演：优先级、duck、全局静音与统一解锁（方案 B） | 已发布（v4.2.0） | [v4.2 方案](../../plan/archive/v4/v4.2/README.md) |
| v4.3-08 | v4.3 | 资产体积预算：模型、贴图、morph 与安装包门槛（方案 A+B） | 已落地 | [v4.3 方案](../../plan/archive/v4/v4.3/README.md) |
| v4.4-12 | v4.4 | 背景与壁纸：内置背景、本地图片/视频与 `wallpaper-pack` | 已发布（v4.4.0） | [v4.4 方案](../../plan/archive/v4/v4.4/README.md) |
| v4.25-01 | v4.25 | 事件触发：Webhook 与本地文件监听 | 已发布（v4.25.0） | [v4.25 方案](../../plan/archive/v4/v4.25/README.md) |
| v4.26-01 | v4.26 | 会排班：一流程多定时与 Webhook Secret 轮换 | 已发布（v4.26.0） | [v4.26 方案](../../plan/archive/v4/v4.26/README.md) |
| v5.0-01 | v5.0 | 会兜底：失败补偿、运行快照、运行治理、Agent 门控与 Webhook HMAC | 已发布（v5.0.1） | [v5.0 方案](../../plan/archive/v5/v5.0/README.md) |
| v5.3-01 | v5.3 | 会记事：受控自由记忆工作区 | 已发布 | [v5.3 方案](../../plan/archive/v5/v5.3/README.md) |
| v5.4-01 | v5.4 | 记得准：规则与证据、任务级评测、工作区收口 | 已发布 | [v5.4 方案](../../plan/archive/v5/v5.4/README.md) |
| v5.5-13 | v5.5 | 信得过：对话内确认、变更追溯、T2 扩展与冲突可见 | 已发布（v5.5.0） | [v5.5 方案](../../plan/archive/v5/v5.5/README.md) |
| v5.6-14 | v5.6 / v5.7 | 在身边：桌宠输入态陪伴与可集成端点 | 已随 v5.7.0 发布 | [v5.6 方案](../../plan/archive/v5/v5.6/README.md) · [v5.7 方案](../../plan/archive/v5/v5.7/README.md) |
| v6.7-01 | v6.7 | 有据可依：参考驱动的动作库补全、预览白名单与动作目录 | 已随 v6.9.0 发布 | [v6.7 方案](../../plan/archive/v6/v6.7/README.md) |
| v6.8-01 | v6.8 | 有张桌子：场景组与课桌，工作态自动出现/收起 | 已随 v6.9.0 发布 | [v6.8 方案](../../plan/archive/v6/v6.8/README.md) |
| v6.9-01 | v6.9 | 串得起来：presence / 剧本 / 舞台全链路接入场景与行为 | 已随 v6.9.0 发布 | [v6.9 方案](../../plan/archive/v6/v6.9/README.md) |
| v7.2-01 | v7.2 | 会议可靠性与性能体验并行；持久幂等、重启对账、SSE 重连与设置性能切片 | v7.2.0 已打私库 tag；GitHub 未发布；仅单 Web 实例 | [v7.2 方案](../../plan/archive/v7/v7.2/README.md) |
| v7.3-15 | v7.3 | 会议级统一知识库与只读工具包垂直试点 | v7.3.0 已打私库 tag；GitHub 未发布；pass-with-notes，原生选择器/清空恢复未覆盖 | [正式方案](../../plan/archive/v7/v7.3/README.md) · [来源候选](./v7.3-15-assistant-meeting-capability-matrix.md) · [发行说明](./v7.3.0-meeting-knowledge-tools.md) |
| v7.4-16 | v7.4 | 角色待机自然度：非周期微动、头眼/眨眼与语音调度 | 2026-12-16 收尾：Task 1–7 completed（带 blocked/限制）；AC-6 用户现有口径 after 4/5/5；补 SPA 切会/延迟/门禁归档，R5 复核入仓；随 v7.10.0 同车发布，无独立 tag | [正式方案](../../plan/archive/v7/v7.4/README.md) · [审查 R5](../../plan/archive/v7/v7.4/review.md) · [来源候选](./v7.4-16-avatar-idle-presence.md) |
| v7.5-17 | v7.5 | 舞台 locomotion M0：位移与脚底接触测量 | 2026-12-16 收尾：M0 Task 1–4 completed、阈值冻结、素材矩阵与 no-go 结论收口；M1 保持 no-go/blocked；证据与 R1 复核入仓；随 v7.10.0 同车发布，无独立 tag | [正式规格](../../plan/archive/v7/v7.5/spec.md) · [任务](../../plan/archive/v7/v7.5/tasks.md) · [Review](../../plan/archive/v7/v7.5/review.md) · [来源候选](./v7.5-17-stage-locomotion.md) |
| v7.6-18 | v7.6 | Windows 桌宠窗口漫游 | 决策门未通过，暂不实现 | [决策记录](../../plan/archive/v7/v7.6/README.md) · [来源候选](./v7.6-18-desktop-pet-roaming.md) |
| v7.10-19 | v7.10 | 目标级授权的桌面任务执行：目标代际复核、审批/ticket/在线 redeem、停止/急停与执行后验证 | v7.10.0 已合入 main 并打私库 tag；GitHub 未发布；独立评审 PASS（P2 全关闭，AC-7 4/5）；打包 E2E 10/10 归档、安装包本地构建验证 | [正式方案](../../plan/archive/v7/v7.10/README.md) · [规格](../../plan/archive/v7/v7.10/spec.md) · [任务](../../plan/archive/v7/v7.10/tasks.md) · [Review](../../plan/archive/v7/v7.10/review.md) · [发行说明](./v7.10.0-targeted-desktop-tasks.md) |
| v7.11-19 | v7.11 | 窗口边缘栖居与空间转场：受限范围显式拖拽视觉附着（坐顶框+靠边） | v7.11.0 已合入 main 并打私库 tag（2026-12-21）；GitHub 未发布；Task 1–5 completed，受限范围正式启用 `go`，默认关闭/无自主寻窗；30 分钟长稳 + 100 次附着/脱离满足冻结预算；保留 blocked/不支持边界；Windows 安装包已本地构建（未签名）并归档 `J:\builds\archive\v7.11.0` | [正式方案](../../plan/archive/v7/v7.11/README.md) · [规格](../../plan/archive/v7/v7.11/spec.md) · [任务](../../plan/archive/v7/v7.11/tasks.md) · [Task 5 验收与决策](../../plan/archive/v7/v7.11/task5-acceptance-20261221.md) · [发行说明](./v7.11.0-window-edge-perching.md) |
