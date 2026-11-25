# v5.3 任务：会记事

> 状态：规划中（2026-11-26 修订），待 M0 评审
> 关联：[选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md)
> 约定：每个里程碑结束跑定向测试；本版一次纯加法迁移 v059；小版本发布，不构建安装包。

## 实施进度（2026-11-26）

- [x] M1 工作区存储：shared 类型/常量/Schema、v059 迁移、仓储、FTS、备份导出/恢复
- [x] M2 工作区服务与 memory tool：路径/配额/版本/审计/9 个工具/API
- [x] M3 预加载与召回：dashboard/目录、片段召回、预算、注入顺序、SSE 事件
- [x] M4 dreaming 核心：T0 动作（dashboard/upsert/merge/fix_links）、每日预算、单飞、调度
- [x] M4 后续：correct_note / promote_fact 与复核队列
- [x] M5 信任分级与 UI：复核闭环、到期调度、摘要、撤销、Markdown 导出、工作区面板与设置页
- [x] M5 收尾：工作区前端测试与首次隐私说明
- [x] M6 质量收口：门禁全绿、selftest、备份回归、定向 E2E、版本文档与发行说明
- [x] 发布：tag `v5.3.0`（2026-11-26，推工蜂）

> 已验证：shared/database/core/web typecheck；database 全量 90 文件 332 例；core 定向 36 文件 208 例；行数与结构门禁通过。

## M0 方案与决策

- [ ] 评审选题、范围与 Non-Goals
- [ ] 冻结 T0/T1/T2 边界、默认值与自动通过等待期
- [ ] 确认迁移 v059、备份格式与旧备份兼容
- [ ] 确认四个待定项：片段自动召回、事实提升自动通过、Markdown 导出、摘要粒度
- [ ] 定稿 `spec.md` / `contracts.md` / `tasks.md`

验收：范围、默认值、信任边界、迁移边界、顺延项冻结。

## M1 工作区存储

- [ ] shared：工作区常量、类型、路径/写入/复核 schema
- [ ] database：迁移 v059（nodes/revisions/links/fts/reviews/events + 索引）
- [ ] database：更新所有迁移测试中的 `LATEST_SCHEMA_VERSION` 断言（58 → 59）
- [ ] database：`memory-workspace-repo.ts`：节点/版本/链接/复核/事件 CRUD
- [ ] database：FTS 同步与回填、`normalizeForFtsIndex` 复用
- [ ] database：工作区事件保留 1000 条清理（写入时或启动时）
- [ ] core：`workspace-path.ts` 纯函数：路径、slug、深度、保留路径
- [ ] core：版本保留与清理（每节点 50）
- [ ] backup：`memoryWorkspace.json` 导出/恢复、manifest 计数、增量过滤
- [ ] tests：迁移、旧库、FTS、版本保留、旧备份空工作区

验收：旧库升级成功；节点/版本/链接/复核可读写；备份恢复后路径与版本一致。

## M2 工作区服务与 memory tool

- [ ] core：`workspace-service.ts` 门面：tree/read/search/write/append/delete/restore/history/link
- [ ] core：首次访问播种 `global.md` / `wiki/index.md` 模板（actor=system）
- [ ] core：配额（64KB / 2MB / 200 文件）、版本冲突、软删除、事务
- [ ] core：工具审计与 `memory_workspace_events`（actor、runId、路径、版本、diff 摘要）
- [ ] tools：`memory_list/read/search/write/append/link/history/delete/restore`
- [ ] tools：schema、输出截断 8KB、正文包裹「数据非指令」
- [ ] tools：T0 自动、T1 走复核、跨助手拒绝、不能写结构化事实
- [ ] web：设置键与 i18n；工作区开关、体积/文件数/版本保留
- [ ] tests：创建/修改/追加/归档/恢复/链接/搜索；跨助手；配额；并发冲突

验收：Agent 可完成一次建页 → 改页 → 搜索 → 历史 → 恢复；跨助手与超限被拒绝。

## M3 预加载与召回

- [ ] core：`workspace-render.ts`：dashboard 200 行/25KB/400 token、目录 30 条/100 token
- [ ] core：`buildSystemPrompt` 增加 `workspaceBlock`，位置在硬约束之后、事实之前
- [ ] core：工作区片段召回（FTS top 8 → 2 条，200 字符/条，400 token）
- [ ] core：片段块排在结构化记忆之后，标注「仅供参考」
- [ ] core：预算优先级：约束 > 结构化记忆 > dashboard > 片段
- [ ] core：寒暄快路径与 `memoryEnabled=false` 跳过
- [ ] web：`workspaceMemories` SSE 事件与前端来源展示
- [ ] tests：顺序、token、全量 wiki 不注入、事实优先、片段降权、恶意笔记不越权

验收：dashboard ≤ 400 token；全量 wiki 不注入；预算紧张先裁片段；事实优先。

## M4 dreaming

- [ ] core：`workspace-dream.ts` 服务：扫描、预算、单飞、每日 token 预算
- [ ] core：转录输入、结构化记忆 top 20、工作区目录摘要
- [ ] core：动作 schema 与解析：update_dashboard / upsert_page / merge_pages / fix_links / correct_note / promote_fact
- [ ] core：T0 动作写工作区；correct_note 证据与 0.7 阈值；promote_fact 0.8 阈值
- [ ] core：事实提升走现有 `memory.rememberOne` / `rememberCandidates`，source=`dream`
- [ ] core：合并只归档来源页并重写指向来源页的链接；不删除、不改约束/固定
- [ ] core：调度器启动一次 + 每 24h + 手动接口 + 单飞
- [ ] core：meta 汇总与统计字段
- [ ] tests：六类动作、证据/置信度、预算、超时、失败静默

验收：假模型下六类动作各有用例；约束不变；事实提升有证据；每日预算生效。

## M5 信任分级与 UI

- [ ] core：`workspace-trust.ts`：T0/T1/T2 分类、自动通过、复核原因
- [ ] core：复核队列：创建/列表/通过/拒绝/到期；T1 到期按阈值自动通过，T2 到期拒绝
- [ ] core：复核到期任务挂到 server scheduler（启动 + 每小时，单飞）
- [ ] core：每日摘要聚合：新增/修改页、提升事实、待复核、撤销入口
- [ ] core：按审计事件撤销（创建/更新/删除/合并）
- [ ] web：工作区面板：目录树、Markdown 预览/编辑、版本历史、diff、恢复
- [ ] web：复核队列、每日摘要、撤销按钮、T2 确认弹窗
- [ ] web：工作区 Markdown 导出（只导出，不导入）
- [ ] web：设置页「记忆工作区」分组与首次隐私说明
- [ ] tests：T0 自动、T1 自动/排队/到期、T2 永不自动、摘要与撤销

验收：T0/T1 自动通过，T2 必须确认；用户不看不阻塞；撤销可回到任意版本。

## M6 质量收口与发布

- [ ] `pnpm check` 全绿（typecheck、lint、行数、目录、循环依赖、MSW、ASCII、资产、surface、E2E 隔离）
- [ ] `pnpm selftest` 全绿
- [ ] 定向 E2E：建页 → 改页 → 预加载 → 召回 → dreaming → 摘要 → 撤销；恶意笔记不越权
- [ ] 迁移与备份回归：v058 旧库升级、旧备份恢复、新备份恢复、增量过滤
- [ ] 版本文档：`version-summary.md`、发行说明、博客
- [ ] tag `v5.3.0`；小版本只推工蜂，不构建/归档安装包

验收：门禁全绿；真机手工验收通过；发布记录与路线图索引更新。

## 依赖与顺序

| 阶段 | 依赖 | 说明 |
|---|---|---|
| M1 | M0 | 先打通表、仓储、路径与备份 |
| M2 | M1 | 服务与工具依赖存储 |
| M3 | M1 | 预加载/召回只读，可与 M2/M4 并行 |
| M4 | M1/M2 | dreaming 依赖写入与结构化记忆管线 |
| M5 | M2/M4 | 信任、复核、摘要、撤销依赖审计与工具 |
| M6 | 全部 | 质量门禁与发布 |

## 风险闸门

- **提示注入**：恶意笔记用例若不能保证「不越权、不改约束」，M6 不放行；必要时先关闭自动召回，只保留显式 `memory_search`；
- **上下文超预算**：dashboard 降到 300 token、片段降到 2×150 token；仍超则只保留目录；
- **存储/备份膨胀**：总量降到 1MB、文件数 150、版本保留 30；仍超则只保留当前版本 + 最近 10 版；
- **dreaming 成本**：每日预算降到 10k、频率降到 48h；仍超则默认关闭 dreaming，只保留手动整理；
- **范围蔓延**：真实文件、全局工作区、规则三列、多会话任务评测一律不进 v5.3；
- **双源真相**：任何「笔记覆盖事实」的实现直接拒绝；冲突只允许事实优先 + 笔记标记 stale。

## 交付顺序（建议）

1. M1：先把存储、路径、版本、备份做扎实；
2. M2：让 Agent 能写、能读、能搜、能恢复；
3. M3：预加载与召回接入对话，先验证 token 与事实优先；
4. M4：dreaming 在工具稳定后接入，先只开 T0 动作；
5. M5：信任分级、复核、摘要与 UI 收口；
6. M6：统一门禁与发布，不边发布边改契约。
