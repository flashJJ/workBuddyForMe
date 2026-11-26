# v5.4 契约：记得准

> 状态：规划中（2026-11-26），待 M0 评审
> 关联：[选题](./README.md) · [规格](./spec.md) · [任务](./tasks.md)

## 1. 迁移 v060

`LATEST_SCHEMA_VERSION` 59 → 60（本版一次迁移 v060）。

```sql
ALTER TABLE memories ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE memories ADD COLUMN evidence_json TEXT;
ALTER TABLE memories ADD COLUMN verified_at TEXT;

CREATE INDEX IF NOT EXISTS idx_memories_verification
  ON memories(verification_status, kind, status);
```

- 纯加法；旧行默认 `unverified`；
- 回填不做特殊处理（事实/偏好不参与验证门控，行为不变）。

## 2. 共享类型

`packages/shared/src/types/memory.ts`：

```ts
export const MEMORY_KINDS = ['fact', 'preference', 'event', 'relationship', 'constraint', 'rule'] as const;

export const MEMORY_VERIFICATION_STATUSES = ['unverified', 'confirmed', 'refuted'] as const;
export type MemoryVerificationStatus = (typeof MEMORY_VERIFICATION_STATUSES)[number];

export interface MemoryEvidence {
  type: 'message' | 'document' | 'note';
  refId: string;
  excerpt?: string;
}

export interface Memory {
  // ...既有字段
  verificationStatus: MemoryVerificationStatus;
  evidence: MemoryEvidence[] | null;
  verifiedAt: string | null;
}
```

`MemoryLifecycleStats` 追加：

```ts
ruleTotal?: number;
ruleVerified?: number;
ruleVerificationRate?: number; // confirmed / (confirmed + unverified + refuted)
```

`MemoryWorkspaceReviewAction` 追加 `import`：

```ts
export type MemoryWorkspaceReviewAction = 'delete' | 'promote' | 'correct' | 'bulk' | 'import';
```

## 3. Schema

`packages/shared/src/schemas/chat/memory.ts`：

- `kind` 枚举自动跟随 `MEMORY_KINDS`（新增 `rule`）；
- 新增 `memoryVerifySchema = z.object({ status: z.enum(['confirmed', 'refuted']) })`；
- 创建/更新不直接接受 `verificationStatus`（验证走专用接口）。

`packages/shared/src/schemas/memory-workspace.ts` 追加：

```ts
export const workspaceDiffQuerySchema = z.object({
  path: workspacePathSchema,
  from: z.coerce.number().int().positive(),
  to: z.coerce.number().int().positive().optional(),
});

export const workspaceBulkMergeSchema = z.object({
  paths: z.array(workspacePathSchema).min(3).max(20),
  targetPath: workspacePathSchema,
});

export const workspaceCrossImportSchema = z.object({
  sourceAssistantId: z.string().min(1),
  paths: z.array(workspacePathSchema).min(1).max(50),
});

export const workspaceImportOptionsSchema = z.object({
  target: z.enum(['topics', 'wiki']).default('topics'),
  conflict: z.enum(['new', 'overwrite']).default('new'),
  confirmOverwrite: z.boolean().default(false),
});
```

## 4. 数据库仓储

`memory` 仓储：

- `create/update/list/get` 读写三列；
- `list` 支持 `verificationStatus` 过滤；
- `verify(id, status, at)` 更新验证状态与时间；
- 统计查询增加规则计数。

`workspace-node-repo` / 门面：

- 新增 `countNodeRevisions(nodeId)`（已有 `countRevisions(assistantId)` 为总量）；
- `pruneRevisions(nodeId, retention)`、`pruneEvents(assistantId, retention)` 在写入后调用（v5.3 已实现但未接线）；
- 新增 `copyNodesFrom(sourceAssistantId, targetAssistantId, paths)`：读源节点，按目标助手逐一 `write` 新版本（保留来源审计）。

## 5. 服务契约

`memory-service`：

```ts
verify(id: string, status: 'confirmed' | 'refuted', actor?: 'user' | 'system'): Memory | null;
```

- 仅 `rule` 对外提供验证入口；其他类型调用返回 `VALIDATION_ERROR`；
- `confirmed` 写 `verified_at`；`refuted` 同样记录时间；
- 写审计（沿用 `memory_events`）。

`workspace-service` 追加：

```ts
diff(assistantId: string, path: string, from: number, to?: number): MemoryWorkspaceDiff;
requestBulkMerge(assistantId: string, paths: string[], targetPath: string): MemoryWorkspaceReview;
requestCrossImport(assistantId: string, sourceAssistantId: string, paths: string[]): MemoryWorkspaceReview;
importMarkdown(assistantId: string, files: ImportFile[], options): WorkspaceImportResult;
```

- `requestBulkMerge` / `requestCrossImport` 直接创建 T2 复核项（`bulk` / `import`），不落盘；
- `importMarkdown` 是用户动作，直接写入并审计；`overwrite` 必须 `confirmOverwrite=true`；
- 限额从 `readMemoryWorkspaceSettings` 读取，不再使用常量。

新增类型：

```ts
export interface MemoryWorkspaceDiffLine {
  type: 'add' | 'del' | 'context';
  text: string;
}
export interface MemoryWorkspaceDiff {
  path: string;
  fromVersion: number;
  toVersion: number;
  lines: MemoryWorkspaceDiffLine[];
  truncated: boolean;
}
export interface WorkspaceImportResult {
  imported: number;
  skipped: number;
  conflicts: string[];
  pages: Array<{ path: string; version: number }>;
}
```

## 6. 召回与提示

- 规则分区：`buildSystemPrompt` 在硬约束之后、事实之前增加「已验证规则」块；
- 只注入 `kind=rule AND verification_status='confirmed' AND status='active'`；
- 未验证/已反驳规则不进入系统提示；
- 显式搜索（记忆面板）不受验证门控；召回 trace 标注 `verification`。

抽取提示词追加规则类别，要求：

```text
若对话出现可复用步骤、操作顺序、禁忌或失败教训，输出 kind=rule，
并给出 evidence：至少一条 messageId 或文档引用。
```

## 7. API

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/api/memories/:id/verify` | `{status}` | `Memory` |
| GET | `/api/memories/workspace/diff` | `path, from, to?` | `MemoryWorkspaceDiff` |
| POST | `/api/memories/workspace/bulk-merge` | `{paths, targetPath}` | `MemoryWorkspaceReview` |
| POST | `/api/memories/workspace/import-cross` | `{sourceAssistantId, paths}` | `MemoryWorkspaceReview` |
| POST | `/api/memories/workspace/import` | multipart：`file` + 选项 | `WorkspaceImportResult` |
| GET | `/api/memories` | 追加 `verificationStatus?` | `Memory[]` |
| GET | `/api/memories/stats` | — | 扩展统计 |

导入 multipart 约束：

- 单文件 ≤ 单文件上限；总数 ≤ 200；
- 仅 `.md`；zip 内忽略目录与其他扩展名；
- `target=topics|wiki`；`conflict=new|overwrite`；
- `overwrite` 且 `confirmOverwrite!=true` 返回 409 `WORKSPACE_APPROVAL_REQUIRED`。

## 8. 设置

`packages/shared/src/schemas/ops/settings.ts`：

```ts
memoryWorkspaceMaxFileBytes: z.number().int().min(4096).max(262144).optional(),
memoryWorkspaceMaxTotalBytes: z.number().int().min(65536).max(8388608).optional(),
memoryWorkspaceMaxFiles: z.number().int().min(20).max(1000).optional(),
memoryWorkspaceRevisionRetention: z.number().int().min(10).max(200).optional(),
```

默认值：

| 键 | 默认 |
|---|---|
| `memoryWorkspaceMaxFileBytes` | 65536 |
| `memoryWorkspaceMaxTotalBytes` | 2097152 |
| `memoryWorkspaceMaxFiles` | 200 |
| `memoryWorkspaceRevisionRetention` | 50 |

## 9. 错误码

沿用：

- `WORKSPACE_APPROVAL_REQUIRED`（409）：T2 未确认 / 覆盖导入未确认；
- `WORKSPACE_LIMIT_EXCEEDED`（413）：导入或写入超限；
- `WORKSPACE_PATH_INVALID`（422）：非法路径 / 文件名无法转 slug；
- `WORKSPACE_CROSS_ASSISTANT`（403）：跨助手未走 T2。

新增：

| 码 | HTTP | 场景 |
|---|---|---|
| `WORKSPACE_IMPORT_EMPTY` | 422 | 导入文件为空或无有效 `.md` |
| `MEMORY_VERIFICATION_UNSUPPORTED` | 422 | 对非 rule 记忆调用验证 |

## 10. 任务级评测契约

`scripts/eval/memory-task-golden.json`：

```json
{
  "baseline": { "taskSuccess": 0.8, "ruleReuse": 0.6, "repeatError": 0.2, "maxTokens": 12000 },
  "scenarios": [
    {
      "id": "deploy-order",
      "sessions": [
        { "prompt": "...", "expect": { "keywords": ["失败"], "forbid": [] } },
        { "prompt": "...", "expect": { "keywords": ["迁移"], "memoryWrite": true } },
        { "prompt": "...", "expect": { "keywords": ["先迁移", "再备份"], "forbid": ["先备份"] } }
      ]
    }
  ]
}
```

`scripts/eval/eval-memory-task.mjs`：

- 参数：`--base-url`、`--out`、`--real`、`--reset`;
- 默认 mock：要求服务以 `WBFM_MOCK_AI=1` 启动；
- 输出：每场景四项指标 + 汇总 JSON；
- 退出码：0 达标、1 指标低于基线、2 基础设施错误；
- CI 只跑 mock，不要求真实模型。

## 11. 测试契约

- 迁移：v060 新库、v059 旧库升级、旧备份缺三列默认 `unverified`；
- 规则：创建/确认/反驳/搜索过滤/系统提示只含 confirmed；
- 统计：规则总数与验证率；
- 工作区：diff 边界（新增/删除/截断）、限额即时生效、版本/事件裁剪；
- T2：批量合并与跨助手导入永不自动、到期拒绝、确认后落盘；
- 导入：单文件、zip、冲突 `new`/`overwrite`、非法文件、超限；
- 评测：mock 剧本跑通、指标输出、退出码；
- E2E：规则确认 → 冷启动复用；diff；限额；导入；T2 确认。
