# v5.5 任务：信得过

> 关联：[选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md)
> 原则：先让用户在对话里能确认，再补追溯与 T2 扩展；不重做工作区地基。

## 实施进度（2026-11-27）

- [x] M0 评审与定稿
- [x] M1 对话内确认
- [x] M2 变更追溯
- [x] M3 T2 扩展：constraint / pinned
- [x] M4 冲突链
- [x] M5 评测报表
- [x] M6 质量收口与发布

## M0 方案与决策

- [x] 评审范围、Non-Goals 与里程碑
- [x] 确认 D1：对话级待确认区 + 查询接口（抽取是 done 后旁路任务，不扩展 SSE）
- [x] 确认 D2：dreaming 为 P0，`memory_propose_change` 工具为 P1
- [x] 确认 D3：聚合 `memory_events` + `memory_workspace_events`，不新增事件表
- [x] 确认 D4：`--real` 只出报告，不进 CI
- [x] 定稿 spec / contracts / tasks

## M1 对话内确认

- [x] shared：`MemoryRuleSuggestion` / `MemoryReviewNotice` / `PendingMemoryConfirmations`，查询 schema
- [x] database：`listUnverifiedRulesByConversation`
- [x] core：`memory-service.pendingRules(conversationId)`
- [x] core：`pendingReviewsForConversation`（payload sourceConversationId 过滤，只取 T1）
- [x] web API：`GET /api/memories/pending`
- [x] web：`memory-confirm-card` 组件、拉取时机（打开会话/done 后延迟/聚焦）
- [x] web：操作后即时移除、失败保留提示
- [x] i18n：卡片文案（中英）
- [x] tests：只带 T1、不带 T2；各最多 3 条；操作后状态

## M2 变更追溯

- [x] shared：
  - [x] `packages/shared/src/types/memory.ts` 追加 `MemoryChangeEntry`（字段同 contracts §2）
  - [x] `packages/shared/src/schemas/chat/memory.ts` 新增 `memoryChangesQuerySchema`（since/limit/source；assistantId 由路由读取，不进 schema）
- [x] database：
  - [x] `memory-event-repo.ts` 新增 `listChangesSince(assistantId, sinceIso, limit)`：JOIN `memories`，可见范围 `m.scope='global' OR m.assistant_id=@assistantId`；返回 id/memoryId/action/actor/createdAt/kind/content/sourceConversationId/sourceMessageId/version
  - [x] `workspace-event-repo.ts` 新增 `listSince(assistantId, sinceIso, limit)`：`created_at >= ?`，按 `created_at DESC, id DESC`，复用 `mapWorkspaceEvent`
- [x] core：
  - [x] 新增 `packages/core/src/memory/lifecycle/ops/changes.ts`：`listMemoryChanges({ memory, workspace }, limit)` 归一化 + 排序 + 截断
  - [x] `memory-service.ts` 增加 `changes(assistantId, { since?, limit?, source? })`，内部直连 `createMemoryEventRepository` / `createMemoryWorkspaceEventRepository`
  - [x] `lifecycle/ops/index.ts` 导出 changes
- [x] web API：`apps/web/src/app/api/memories/changes/route.ts`（`defineRoute` + `jsonOk` + `parseSearch` + `requireAssistantId`）
- [x] web：
  - [x] `lib/api/endpoints/knowledge.ts` 增 `memoryChanges`；`endpoints.ts` 增 `QUERY_KEYS.memoryChanges(assistantId, since, limit, source)`
  - [x] `lib/hooks/assistant/use-memory-workspace.ts` 增 `useMemoryChanges`（`useVisibleQuery`）
  - [x] 新增 `features/memory/workspace/memory-changes-list.tsx`，挂到 `workspace-panel.tsx` 树/编辑器之后
  - [x] 记忆条目跳 `/chat?conversation=…&message=…`；工作区条目点击 `onOpenPath(path)` 打开编辑器
  - [x] 抽出 `features/memory/workspace/workspace-labels.ts`，`workspace-digest.tsx` 与变更列表共用动作/角色文案
- [x] i18n：
  - [x] `memory.changes.title/empty/sourceMemory/sourceWorkspace/openMessage/openPage`
  - [x] `memory.stats.action.confirm/refute`
  - [x] 中英文同步（`packages/shared/src/i18n/messages/memory.ts`）
- [x] tests：
  - [x] `memory-event-repo.test.ts`：global/本助手可见、其他助手排除、since、limit、倒序
  - [x] `workspace-event-repo.test.ts`：`listSince` 隔离、since、limit、倒序
  - [x] `packages/core/src/memory/__tests__/memory-changes.test.ts`：跨来源排序、source 过滤、limit、空结果
  - [x] `apps/web/src/app/api/memories/memories.test.ts` 追加 `/api/memories/changes` 用例

## M3 T2 扩展

- [x] shared：动作 `constraint` / `pinned`，两个负载 schema（`workspaceConstraintReviewSchema` / `workspacePinnedReviewSchema`）
- [x] core：`requestConstraintChange` / `requestPinnedChange`（`review/workspace-t2-memory.ts`，只建复核项）
- [x] core：`applyReview` 统一协调 T2、审计、到期拒绝（`WorkspaceT2Coordinator`）
- [x] core：dreaming 产出 `propose_constraint` T2 复核项，不直接写记忆
- [x] core（P1）：`memory_propose_change` 工具与桥接注册（只返回 reviewId）
- [x] web：复核队列 constraint/pinned 展示、T2 二次确认与固定项确认文案
- [x] tests：永不自动、到期拒绝、约束落库 pinned、固定项切换、非本助手记忆拒绝、工具提议

## M4 冲突链

- [x] shared：`MemoryChainEntry`
- [x] database：`listChainBySubjectKey`（版本升序，含 superseded）
- [x] core：`memory-service.chain`（无 subjectKey 返回单条；未知 id 返回空）
- [x] web API：`GET /api/memories/[id]/chain`（不存在 404）
- [x] web：记忆行「版本链」展开，active 高亮、superseded 标注被谁取代
- [x] tests：无 subjectKey、多版本、superseded 链、路由 404、active 高亮

## M5 评测报表

- [x] eval：`--report=PREFIX` 双写 `PREFIX.json` / `PREFIX.md`（保留 `--out`）
- [x] eval：mock 与 real 共用对照模板，报告含模式/模型/样本数/失败用例/回答摘要
- [x] eval：回答只留 160 字摘要，不落完整回答与提示词
- [x] docs/development.md 使用说明
- [x] tests：Markdown 结构、摘要脱敏、双写路径与后缀处理

## M6 质量收口与发布

- [x] `pnpm check` 全绿
- [x] `pnpm selftest` 全绿（7/7）
- [x] 定向 E2E：`memory-v55.spec.ts` 5/5（待确认排除 T2、变更追溯、T2 约束、版本链）
- [x] 零迁移回归：迁移 58 文件/167 例、备份恢复 14 例
- [x] 版本文档、发行说明、博客（3 篇）、索引
- [x] tag `v5.5.0`（小版本只推工蜂）

## 依赖与顺序

1. M1 只依赖现有 verify / reviews 接口，可先落；
2. M2 与 M3 可并行，但 M3 的复核卡片仍不进对话；
3. M4 依赖 M2 的仓储改动；
4. M5 独立，最后统一跑；
5. M6 统一门禁与文档。

## 风险闸门

| 闸门 | 触发 | 处理 |
|---|---|---|
| 卡片噪声 | 单轮候选 >3 条 | 只展示前 3 条，其余引导到面板 |
| T2 越权 | 工具被要求直接写约束 | 只建复核项，拒绝直接写 |
| 追溯性能 | 事件量增长 | limit 默认 50、最大 200；沿用 1000 条保留 |
| 零迁移破裂 | 确需索引 | 只允许纯加法 v061，并补迁移测试 |
| 评测偏差 | 真实模型抽样不稳 | 报告记录模型与样本数，不作为 CI 阻断 |
