# v5.5 契约：信得过

> 状态：规划中（2026-11-27），待 M0 评审
> 关联：[选题](./README.md) · [规格](./spec.md) · [任务](./tasks.md)

## 1. 迁移与兼容

- 本版**零迁移**，`LATEST_SCHEMA_VERSION` 保持 60；
- `memory_workspace_reviews.action` 为 TEXT，无枚举约束，新增动作不需要 DDL；
- 复核负载为 JSON，新动作使用独立 schema 校验。

## 2. 共享类型

`packages/shared/src/types/memory.ts` 追加：

```ts
/** v5.5：对话内待确认规则（live 提示，不落库） */
export interface MemoryRuleSuggestion {
  id: string;
  content: string;
  confidence: number;
  evidence: MemoryEvidence[];
}

/** v5.5：对话内待处理复核（仅 T1；T2 不进对话卡片） */
export interface MemoryReviewNotice {
  id: string;
  action: MemoryWorkspaceReviewAction;
  path: string | null;
  summary: string;
}

/** v5.5：变更追溯条目 */
export interface MemoryChangeEntry {
  source: 'memory' | 'workspace';
  at: string;
  actor: string;
  action: string;
  summary: string;
  memoryId?: string;
  path?: string;
  conversationId?: string;
  messageId?: string;
  reviewId?: string;
  version?: number;
}

/** v5.5：subjectKey 版本链 */
export interface MemoryChainEntry {
  id: string;
  version: number;
  content: string;
  status: MemoryStatus;
  validFrom: string | null;
  validTo: string | null;
  supersededBy: string | null;
  createdAt: string;
}

/** v5.5：对话级待确认候选（只读；assistantId 由会话归属推导） */
export interface PendingMemoryConfirmations {
  assistantId: string;
  rules: MemoryRuleSuggestion[];
  reviews: MemoryReviewNotice[];
}
```

`MemoryWorkspaceReviewAction` 追加：

```ts
| 'constraint'
| 'pinned'
```

## 3. Schema

`packages/shared/src/schemas/memory-workspace.ts`：

```ts
export const workspaceConstraintReviewSchema = z.object({
  kind: z.literal('constraint'),
  content: z.string().min(1).max(500),
  subjectKey: z.string().min(1).max(120).optional(),
  reason: z.string().max(300).optional(),
});

export const workspacePinnedReviewSchema = z.object({
  kind: z.literal('pinned'),
  memoryId: z.string().min(1),
  pinned: z.boolean(),
  reason: z.string().max(300).optional(),
});

export const workspaceT2ChangeSchema = z.discriminatedUnion('kind', [
  workspaceConstraintReviewSchema,
  workspacePinnedReviewSchema,
]);
```

`packages/shared/src/schemas/chat/memory.ts`：

```ts
// assistantId 与 pending 一致，由路由 requireAssistantId 读取，不进入 schema
export const memoryChangesQuerySchema = z.object({
  since: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  source: z.enum(['all', 'memory', 'workspace']).default('all'),
});

export const memoryPendingQuerySchema = z.object({
  conversationId: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(5).default(3),
});
```

## 4. 数据库仓储

- `memory-repo`：
  - `listUnverifiedRulesByConversation(conversationId, limit)`：`kind='rule' AND verification_status='unverified' AND status='active' AND source_conversation_id=?`；
  - `listChainBySubjectKey(subjectKey)`：按 `version` 升序；
  - `setPinned(id, pinned)`：写审计由服务层负责。
- `memory-event-repo`：`listChangesSince(assistantId, sinceIso, limit)`，JOIN `memories` 过滤 `scope='global' OR assistant_id=?`，按 `created_at DESC, id DESC`。
- `workspace-event-repo`：`listSince(assistantId, sinceIso, limit)`，复用现有事件表；单助手保留 1000 条，无需新索引。
- 复核仓储：无需改动，动作与新负载直接复用。

## 5. 服务契约

`memory-service`：

```ts
pendingRules(conversationId: string, limit = 3): MemoryRuleSuggestion[];
chain(id: string): MemoryChainEntry[];
setPinned(id: string, pinned: boolean): Promise<Memory | null>;
changes(
  assistantId: string,
  options?: { since?: string; limit?: number; source?: 'all' | 'memory' | 'workspace' },
): MemoryChangeEntry[];
```

- `pendingRules` 只读，不改变验证状态；
- `chain` 无 `subjectKey` 时返回单条；
- `setPinned` 只接受 `active` 记忆，写 `memory_events`。

`workspace-service`：

```ts
pendingReviewsForConversation(
  assistantId: string,
  conversationId: string,
  limit = 3,
): MemoryReviewNotice[];
```

- 只返回 `status=pending` 且 payload.sourceConversationId 匹配的 T1 动作（`delete` / `correct` / `promote` / `refute`）；
- `bulk` / `import` / `constraint` / `pinned` 一律排除。

`workspace-review-actions`：

- `requestConstraintChange(input)` / `requestPinnedChange(input)`：创建 T2 复核项，`expiresAt = now + 168h`，永不自动；
- `applyReview` 增加 `constraint` / `pinned` 分支，确认后应用并写审计，拒绝/到期只写审计。

`dreaming`（P0）：允许产出 `constraint` T2 复核项；不直接写记忆。

## 6. Agent 工具（P1）

`memory_propose_change`：

```ts
{
  kind: 'constraint' | 'pinned';
  content?: string;   // constraint 必填
  memoryId?: string;  // pinned 必填
  pinned?: boolean;   // pinned 必填
  reason?: string;
}
```

- 只创建复核项，返回 `{ reviewId, expiresAt }`；
- 不直接写记忆、不改工具权限；确认前不生效；
- 工具描述符、surface 清单与测试同步登记。

## 7. HTTP API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/memories/pending` | 对话级待确认规则与 T1 复核（只读） |
| GET | `/api/memories/changes` | 变更追溯聚合 |
| GET | `/api/memories/[id]/chain` | subjectKey 版本链 |
| POST | `/api/memories/workspace/reviews` | 既有入口，支持 constraint/pinned 负载（内部/dreaming 使用） |
| POST | `/api/memories/[id]/verify` | 既有，不变 |

SSE 契约不变；待确认候选通过查询接口按会话拉取。

## 8. UI 契约

- 聊天：`memory-confirm-card.tsx`（折叠、规则/复核两类、操作后标记完成）；
- 记忆面板：`memory-changes-list.tsx`、`memory-chain.tsx`、`memory-provenance.tsx`；
- 复核队列：新增 constraint/pinned 文案与前后差异；
- i18n：中英文案，键名在 `memory.*` 下扩展。
