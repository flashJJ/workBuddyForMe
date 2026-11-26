# v5.4 任务：记得准

> 关联：[选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md)
> 原则：先补规则与证据，再做任务级评测与工作区治理；不改 v5.3 的工作区地基。

## 实施进度（2026-11-26）

- [x] M0 评审与定稿
- [x] M1 规则存储：迁移 v060、三列、kind、仓储与验证接口
- [x] M2 规则抽取与 UI：提示词、候选、筛选、徽标、统计
- [x] M3 T2 确认链路：批量合并、跨助手导入、确认弹窗
- [x] M4 工作区收口：diff、可配限额、保留裁剪、Markdown 导入
- [x] M5 任务级评测：脚本、剧本、基线、CI 入口
- [x] M6 质量收口与发布

## M0 方案与决策

- [x] 评审范围、Non-Goals 与里程碑
- [x] 确认 D1：新增 `rule` 类型，三列对全部记忆生效
- [x] 确认 D2：T2 首批为批量合并 + 跨助手导入
- [x] 确认 D3：Markdown 单文件 + zip，冲突新建默认、覆盖确认
- [x] 确认 D4：mock 离线评测进 CI，真实模型可选
- [x] 定稿 spec / contracts / tasks

## M1 规则存储

- [x] shared：`MEMORY_KINDS` 增加 `rule`；验证状态、证据类型
- [x] shared：`Memory` / 创建更新 schema / 统计字段
- [x] database：迁移 v060（三列 + 索引），注册 runner
- [x] database：更新所有迁移测试的 `LATEST_SCHEMA_VERSION` 59 → 60
- [x] database：记忆仓储读写三列、按验证状态过滤、verify
- [x] core：`memory-service.verify()`，非 rule 拒绝
- [x] core：手动创建规则默认 confirmed；抽取默认 unverified
- [x] backup：`memories.json` 三列；旧档恢复补默认
- [x] tests：迁移、旧库、旧备份、验证接口

## M2 规则抽取与 UI

- [x] core：抽取提示词增加规则/陷阱/可复用步骤类别
- [x] core：规则证据校验（至少一条），无证据降级为普通 fact
- [x] core：系统提示增加「已验证规则」分区（硬约束之后、事实之前）
- [x] core：召回只注入 confirmed 规则；trace 标注验证状态
- [x] core：dreaming 可产出规则候选与反驳复核项
- [x] web：记忆面板规则筛选、验证徽标、确认/反驳
- [x] web：统计卡规则总数与验证率
- [x] i18n：类别、徽标、操作文案（中英）
- [x] tests：提示词顺序、门控、UI 操作

## M3 T2 确认链路

- [x] shared：复核动作增加 `import`；T2 请求 schema
- [x] core：`requestBulkMerge` / `requestCrossImport` 创建 T2 复核项
- [x] core：T2 到期一律 rejected；确认后应用负载
- [x] core：跨助手导入复制节点并留审计
- [x] web：工作区批量合并入口 + 二次确认
- [x] web：复核队列 T2 标识与高风险确认弹窗
- [x] web：跨助手导入入口（源助手 → 目标助手）
- [x] tests：永不自动、到期拒绝、确认/拒绝审计

## M4 工作区收口

- [x] core：逐行 diff 纯函数（新增/删除/上下文/截断）
- [x] core：`workspace-service.diff()`
- [x] web：历史面板「查看 diff」对话框
- [x] shared/core：四个限额设置字段与默认值
- [x] core：写入读取设置；超限提示当前值/上限
- [x] core：版本保留与事件保留真正裁剪（含启动清理）
- [x] core：Markdown 导入（单文件/zip、slug、冲突、配额、审计）
- [x] web：导入入口、冲突确认、结果反馈
- [x] tests：diff 边界、限额生效、裁剪、导入矩阵

## M5 任务级评测

- [x] 剧本：2-5 轮多会话 golden（至少 2 个场景）
- [x] `scripts/eval/eval-memory-task.mjs`：mock 离线、指标、JSON、退出码
- [x] `package.json` 增加 `eval:memory:task`
- [x] 无记忆对照与有记忆对照
- [x] CI/本地说明写入 docs/development.md
- [x] tests：报告结构与阈值判定

## M6 质量收口与发布

- [x] `pnpm check` 全绿
- [x] `pnpm selftest` 全绿
- [x] 定向 E2E：规则确认→复用、diff、限额、导入、T2
- [x] 迁移与备份回归：v059 旧库、旧备份、新备份、增量
- [x] 版本文档、发行说明、博客、索引
- [x] tag `v5.4.0`（小版本只推工蜂）

## 依赖与顺序

1. M1 先落迁移与类型，M2 依赖 M1 的规则模型；
2. M3 与 M4 可并行，但都依赖 M2 的复核/设置基础；
3. M5 依赖 M1-M2 的规则能力与 mock 剧本；
4. M6 最后统一门禁与文档。

## 风险闸门

| 闸门 | 触发 | 处理 |
|---|---|---|
| 规则噪声 | 抽取规则占比 >30% 或无证据 | 降级为 fact / 不写入 |
| 迁移回归 | 旧库或旧备份失败 | 回滚迁移，只保留纯加法列 |
| T2 体验 | 确认弹窗打断高频操作 | 仅批量/跨助手触发，单条仍 T1 |
| 导入风险 | 覆盖误操作 | 默认新建，覆盖需二次确认 |
| 评测成本 | mock 剧本 token 超预算 | 缩小场景，只保留 2 轮闭环 |
