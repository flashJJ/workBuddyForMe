# v5.5 规格：信得过

> 状态：规划中（2026-11-27），待 M0 评审
> 关联：[选题](./README.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 原则：不改 v5.3 工作区地基与 T0/T1/T2 分层；只补用户侧确认与追溯。

## 1. 目标

1. 对话内处理本轮产生的规则候选与 T1 复核项；
2. 记忆与工作区变更可追溯到来源消息、版本或复核项；
3. 约束/固定项变更纳入 T2，永不自动；
4. 冲突裁决的版本链对用户可见；
5. 真实模型记忆评测产出可复现报告；
6. 零迁移，旧库与旧备份兼容。

## 2. 非目标

- 跨设备同步、云端记忆、多人协作；
- 真实文件双向同步、文件监听、外部编辑器实时编辑；
- Agent 直接写硬约束、固定项或工具权限；
- 语义关系图、多跳检索、社区聚类；
- 在线评测看板与定时评测；
- 重做工作区存储与信任分级。

## 3. 对话内确认（S1）

### 3.1 载体与拉取

- 记忆抽取是 done 之后的旁路任务，因此不扩展 SSE，改为对话级「待确认记忆」区：
  - `GET /api/memories/pending?conversationId=...` 返回本会话候选；
  - 打开会话时拉取；done 后延迟刷新（2s 与 8s 各一次）；窗口重新聚焦时刷新；
- 候选来源：
  - `kind=rule`、`verification_status=unverified`、`status=active`、`source_conversation_id=当前会话` 的记忆（最多 3 条）；
  - `status=pending` 且 payload.sourceConversationId 为当前会话的 T1 复核项（`delete` / `correct` / `promote` / `refute`，最多 3 条）；
- T2（`bulk` / `import` / `constraint` / `pinned`）不进候选接口；
- 接口只读，不改变任何状态；未处理项继续按原到期规则流转。

### 3.2 卡片

- 位置：消息列表与输入框之间的折叠条「待确认记忆 N 项」，默认折叠；无候选不渲染；
- 规则卡：正文、证据摘要（最多 2 条）、置信度、确认/反驳；
- 复核卡：动作中文名、目标路径或内容摘要、通过/拒绝；
- 操作后即时从卡片移除；失败保留并提示。

### 3.3 操作

- 复用现有接口：`POST /api/memories/[id]/verify`、`POST /api/memories/workspace/reviews/[id]`；
- 审计沿用 `memory_events` / `memory_workspace_events`；
- 刷新页面后仍由查询接口重建卡片，不依赖 live 状态。

## 4. 变更追溯（S2）

- 聚合接口 `GET /api/memories/changes`：
  - 参数：`assistantId`、`since?`、`limit?`（默认 50，最大 200）、`source?=all|memory|workspace`；
  - 归一化条目：source、at、actor、action、summary、memoryId、path、conversationId、messageId、reviewId、version；
  - 排序：时间倒序；同时间按来源内 id 倒序。
- 面板：
  - 记忆工作区 tab 增加「最近变更」列表，点击条目跳转到对应页面版本 diff、复核项或来源消息；
  - 规则/事实行增加「来源」操作：有 `sourceMessageId` 时跳转会话消息；证据列表可展开。
- 边界：只读；不做跨助手聚合；不改变导出格式。

### 4.1 落地设计（M2）

- 可见范围：`memory_events` 无 `assistant_id`，通过 `JOIN memories` 过滤 `scope='global' OR assistant_id=当前助手`；会话级记忆（无助手列）本版不进聚合，避免跨助手泄露，来源查看仍走规则/事实行的来源跳转。
- 缺省值：`since` 省略视为 `1970-01-01T00:00:00.000Z`；`limit` 默认 50，最大 200；`source` 默认 `all`。
- 排序：`at` 倒序；同一时刻先 `memory` 后 `workspace`，再按各自事件 id 倒序，保证结果稳定。
- 摘要：memory 条目取内容前 80 字符；workspace 条目取 `path`，无路径时取动作名。
- 片上文件：
  - db：`memory-event-repo.listChangesSince`、`workspace-event-repo.listSince`
  - core：`memory/lifecycle/ops/changes.ts`、`memory-service.changes`
  - api：`app/api/memories/changes/route.ts`
  - ui：`memory-changes-list.tsx` + `workspace-labels.ts`
- 零迁移：只读查询，无索引/表变更。

## 5. T2 扩展（S3）

- 新增复核动作 `constraint`（新增/修改硬约束）与 `pinned`（置顶/取消置顶）；
- 生产者：
  - P0 dreaming：发现稳定偏好或明确禁止时，提出 T2 复核项；
  - P1 Agent 工具 `memory_propose_change`：只创建复核项，返回 `reviewId`，不落盘；
- 规则：永不自动；`expiresAt = now + 168h`；到期 `rejected`；确认后应用并写审计；拒绝只写审计；
- 应用语义：
  - `constraint`：创建或更新 `kind=constraint` 记忆，同 `subjectKey` 走 v2.26 冲突逻辑；
  - `pinned`：切换目标记忆 `pinned`，只允许 `active` 记忆；
- 用户在面板手工编辑仍即时生效（用户本人可信），不经过 T2。

## 6. 冲突链（S4）

- `GET /api/memories/[id]/chain`：返回同 `subjectKey` 的所有版本（无 `subjectKey` 时返回单条）；
- 字段：id、version、content、status、validFrom、validTo、supersededBy、createdAt；
- 面板：记忆行展开后显示版本链，当前 `active` 高亮，`superseded` 标注被谁取代；
- 只读，不提供链上直接回滚（回滚走既有手工编辑）。

## 7. 评测报表（S5）

- `pnpm eval:memory:task -- --real --report=docs/plan/v5.5/eval-report`：
  - 输出 `report.json` 与 `report.md`；
  - 对照 mock 基线四项指标（任务成功率、规则复用率、重复错误率、token）；
  - `--real` 不改变退出码判定，CI 仍以 mock 为准；
- 报告包含场景、模型、样本数、失败用例与回答摘要；不含密钥与完整提示词。

## 8. 兼容与验收

- 零迁移：schema 60 不变；
- done 帧新增字段可选，旧客户端忽略；
- 旧库/旧备份无变化；
- 验收：`pnpm check`、`pnpm selftest`、定向 E2E（对话内确认、变更追溯、T2 constraint/pinned、chain）、评测报表可复现。
