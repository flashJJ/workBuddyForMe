# v5.8 契约：有自己

> 冻结对象：表结构（schema 61）、shared 类型与常量、设置字段、HTTP 接口、prompt 段、审计、导出格式
> 关联：[选题](./README.md) · [规格](./spec.md) · [任务](./tasks.md)

## 1. 迁移契约

- 文件：`packages/database/src/migrations/v061-avatar-self.ts`，导出 `migrateV061(db: Database): void`；
- 注册：`packages/database/src/migrations/runner.ts` 追加 `{ version: 61, description: 'v5.8: 桌宠自我档案/自传体记忆/心愿/反思/策略/审计（纯加法）', up: migrateV061 }`；
- `LATEST_SCHEMA_VERSION = 61`；纯加法、可重复执行、无数据回填；
- 旧库升级只新增空表；旧备份恢复后 6 表为空，首次启用时由 `ensureSelfProfile` 建档。

### 1.1 DDL

```sql
CREATE TABLE IF NOT EXISTS avatar_selves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  self_key TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  self_reference TEXT,
  origin TEXT,
  narrative TEXT NOT NULL DEFAULT '',
  narrative_version INTEGER NOT NULL DEFAULT 1,
  traits_json TEXT NOT NULL DEFAULT '[]',
  likes_json TEXT NOT NULL DEFAULT '[]',
  dislikes_json TEXT NOT NULL DEFAULT '[]',
  boundaries_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  origin_story_at TEXT,
  last_reflected_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS avatar_self_memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  self_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  importance REAL NOT NULL DEFAULT 0.5,
  confidence REAL NOT NULL DEFAULT 0.6,
  status TEXT NOT NULL DEFAULT 'active',
  source TEXT NOT NULL,
  source_conversation_id TEXT,
  source_message_id TEXT,
  subject_key TEXT,
  occurred_at TEXT,
  recall_count INTEGER NOT NULL DEFAULT 0,
  last_recalled_at TEXT,
  review_required INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_self_memories_scope
  ON avatar_self_memories(self_key, status, importance DESC);
CREATE INDEX IF NOT EXISTS idx_self_memories_recent
  ON avatar_self_memories(self_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_self_memories_subject
  ON avatar_self_memories(self_key, subject_key);

CREATE TABLE IF NOT EXISTS avatar_self_desires (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  self_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  intensity REAL NOT NULL DEFAULT 0.5,
  status TEXT NOT NULL DEFAULT 'open',
  source TEXT NOT NULL,
  origin_memory_id INTEGER,
  cooldown_until TEXT,
  expires_at TEXT,
  last_acted_at TEXT,
  act_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_self_desires_scope
  ON avatar_self_desires(self_key, status, intensity DESC);

CREATE TABLE IF NOT EXISTS avatar_self_reflections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  self_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  narrative_before TEXT,
  narrative_after TEXT NOT NULL,
  narrative_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'applied',
  memory_count INTEGER NOT NULL DEFAULT 0,
  watermark_memory_id INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_self_reflections_scope
  ON avatar_self_reflections(self_key, created_at DESC);

CREATE TABLE IF NOT EXISTS avatar_self_strategies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  self_key TEXT NOT NULL,
  domain TEXT NOT NULL,
  key TEXT NOT NULL,
  statement TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0.5,
  trials INTEGER NOT NULL DEFAULT 0,
  successes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  last_used_at TEXT,
  last_outcome_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(self_key, domain, key)
);

CREATE INDEX IF NOT EXISTS idx_self_strategies_scope
  ON avatar_self_strategies(self_key, status, confidence DESC);

CREATE TABLE IF NOT EXISTS avatar_self_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  self_key TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_kind TEXT,
  target_id TEXT,
  summary TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_self_events_scope
  ON avatar_self_events(self_key, created_at DESC);
```

## 2. 共享类型契约

文件：`packages/shared/src/types/self.ts`，从 `types/index.ts` 导出。

```ts
export const SELF_MEMORY_KINDS = [
  'experience', 'feeling', 'preference', 'promise', 'boundary', 'belief',
] as const;
export type SelfMemoryKind = (typeof SELF_MEMORY_KINDS)[number];

export const SELF_MEMORY_STATUSES = ['candidate', 'active', 'archived', 'superseded'] as const;
export type SelfMemoryStatus = (typeof SELF_MEMORY_STATUSES)[number];

export const SELF_MEMORY_SOURCES = ['extract', 'reflect', 'manual'] as const;

export const SELF_DESIRE_KINDS = ['want', 'curiosity', 'care', 'plan'] as const;
export const SELF_DESIRE_STATUSES = ['open', 'pursuing', 'satisfied', 'dropped', 'expired'] as const;

export const SELF_STRATEGY_DOMAINS = ['timing', 'topic', 'tone', 'initiative'] as const;
export const SELF_STRATEGY_STATUSES = ['active', 'retired'] as const;

export const SELF_EVENT_ACTORS = ['self', 'user', 'system'] as const;
export const SELF_EVENT_ACTIONS = [
  'profile.create', 'profile.update', 'profile.reset',
  'memory.extract', 'memory.extract_failed', 'memory.confirm', 'memory.archive',
  'memory.delete', 'memory.supersede',
  'desire.create', 'desire.update', 'desire.satisfy', 'desire.drop', 'desire.express',
  'reflect.run', 'reflect.failed', 'reflect.apply', 'reflect.reject',
  'strategy.create', 'strategy.update', 'strategy.retire',
  'initiative.send', 'initiative.blocked', 'initiative.replied', 'initiative.ignored',
  'export', 'import', 'pause', 'resume',
] as const;
export type SelfEventAction = (typeof SELF_EVENT_ACTIONS)[number];

export interface SelfProfile {
  id: string;
  selfKey: string;
  displayName: string;
  selfReference: string | null;
  origin: string | null;
  narrative: string;
  narrativeVersion: number;
  traits: string[];
  likes: string[];
  dislikes: string[];
  boundaries: string[];
  status: 'active' | 'paused' | 'archived';
  originStoryAt: string | null;
  lastReflectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SelfMemory {
  id: string;
  selfKey: string;
  kind: SelfMemoryKind;
  content: string;
  importance: number;
  confidence: number;
  status: SelfMemoryStatus;
  source: 'extract' | 'reflect' | 'manual';
  sourceConversationId: string | null;
  sourceMessageId: string | null;
  subjectKey: string | null;
  occurredAt: string | null;
  recallCount: number;
  lastRecalledAt: string | null;
  reviewRequired: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SelfDesire { /* 对应 avatar_self_desires，字段同构，id 为字符串 */ }
export interface SelfReflection { /* 对应 avatar_self_reflections */ }
export interface SelfStrategy { /* 对应 avatar_self_strategies */ }
export interface SelfEvent { /* 对应 avatar_self_events */ }
```

常量文件：`packages/shared/src/constants/self.ts`，从 `constants/index.ts` 导出。

| 常量 | 值 | 用途 |
|---|---|---|
| `CONTEXT_QUOTA_SELF` | `0.05` | self 块窗口占比上限 |
| `SELF_BLOCK_MAX_TOKENS` | `320` | self 块硬上限 |
| `SELF_ORIGIN_MAX_CHARS` | `300` | 来历上限 |
| `SELF_NARRATIVE_MAX_CHARS` | `240` | 叙事上限 |
| `SELF_MEMORY_MAX_CHARS` | `80` | 单条自传记忆上限 |
| `SELF_MEMORY_MAX_PER_TURN` | `3` | 每回合新增上限 |
| `SELF_CANDIDATE_TTL_DAYS` | `7` | T1 待确认有效期 |
| `SELF_DESIRE_MAX_CHARS` | `60` | 心愿单条上限 |
| `SELF_DESIRE_MAX_OPEN` | `20` | 同时 open 上限 |
| `SELF_DESIRE_TTL_DAYS` | `14` | 心愿默认过期 |
| `SELF_STRATEGY_MAX_ACTIVE` | `12` | active 策略上限 |
| `SELF_REFLECT_MIN_NEW_MEMORIES` | `3` | 反思触发门槛 |
| `SELF_REFLECT_MIN_HOURS` | `20` | 反思节流 |
| `SELF_IDLE_SECONDS` | `600` | 自发小动作待机门槛 |
| `SELF_EXPRESSION_MIN_GAP_MINUTES` | `20` | 自发小动作间隔 |
| `SELF_EXPRESSION_DAILY_MAX` | `6` | 自发小动作每日上限 |
| `SELF_EVENT_RETENTION` | `1000` | 每 selfKey 审计保留 |

## 3. 设置契约

写入 `packages/shared/src/schemas/ops/settings.ts`（全部 optional，缺省由 core 常量兜底）：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `selfMemoryEnabled` | boolean | `true` | 自我档案 + 自传体记忆 + 注入总开关 |
| `selfReflectEnabled` | boolean | `true` | 离线反思开关 |
| `selfIdleExpressionEnabled` | boolean | `true` | 自发小动作开关（低频，可关） |
| `selfInitiativeEnabled` | boolean | `false` | 心愿驱动主动发起开关 |
| `selfInitiativeDailyLimit` | int 1–10 | `3` | 每日主动发起上限 |
| `selfInitiativeMinGapMinutes` | int 30–1440 | `180` | 两次主动发起最小间隔 |

默认值同步写入 `packages/core/src/services/settings/settings-defaults.ts`；`selfInitiativeEnabled=true` 仍要求 `proactiveEnabled=true`。

## 3.1 主动发起请求扩展

`POST /api/chat/proactive` 保持原契约，新增可选 `selfContext`：

| 字段 | 类型 | 说明 |
|---|---|---|
| `selfContext.quiet` | boolean | 安静模式；true 时不发起 |
| `selfContext.focus` | boolean | 工作专注；true 时不发起 |
| `selfContext.sleeping` | boolean | 睡眠；true 时不发起 |

`selfInitiativeEnabled=true` 时服务端先领取心愿；被挡住时返回只含 `done` 的空轮（前端无气泡），不退回通用问候。

## 4. HTTP 契约

命名空间 `/api/self`；错误沿用 `{ error: { code, message } }`；所有写操作校验 `selfKey`（缺省当前 `avatarModelId`）。

| 方法/路径 | 入参 | 出参 |
|---|---|---|
| `GET /api/self` | — | `{ profile, counts: { memories, candidates, desires, strategies }, settings }` |
| `PATCH /api/self` | `{ displayName?, selfReference?, origin?, traits?, likes?, dislikes?, boundaries?, status? }` | `{ profile }`（`status` 仅 `active`/`paused`） |
| `POST /api/self/reset` | `{ confirm: true }` | `{ archivedMemories, archivedDesires, resetNarrative: true }` |
| `POST /api/self/awaken` | — | `{ profile, created, say }`（首次自述，每个 selfKey 一次；失败走模板兜底） |
| `GET /api/self/memories` | `?status=&kind=&limit=50` | `{ memories, total }` |
| `PATCH /api/self/memories/[id]` | `{ action: 'confirm' \| 'archive' \| 'promote' }` | `{ memory }` |
| `DELETE /api/self/memories/[id]` | — | `{ deleted: true }` |
| `GET /api/self/desires` | `?status=open` | `{ desires }` |
| `POST /api/self/desires/next` | — | `{ desire: SelfDesire \| null }`（领取一次自发表达；服务端限流与审计） |
| `POST /api/self/desires` | `{ kind, content, intensity? }` | `{ desire }` |
| `PATCH /api/self/desires/[id]` | `{ status: 'pursuing' \| 'satisfied' \| 'dropped', intensity? }` | `{ desire }` |
| `GET /api/self/reflections` | `?limit=20` | `{ reflections }` |
| `POST /api/self/reflect` | `{ force?: boolean }` | `{ reflection, applied, reason }`（被挡住/失败时 200 + reason，不报错） |
| `POST /api/self/reflections/[id]/apply` | — | `{ reflection, profile }`（pending=确认生效；applied=回滚到该版本） |
| `POST /api/self/reflections/[id]/reject` | — | `{ rejected: true }` |
| `GET /api/self/strategies` | `?status=active` | `{ strategies }` |
| `PATCH /api/self/strategies/[id]` | `{ status: 'retired' }` | `{ strategy }` |
| `GET /api/self/events` | `?limit=50` | `{ events }` |
| `GET /api/self/export` | `?format=json\|md` | 文件流（`Content-Disposition: attachment`） |

写操作审计：`profile.update`、`memory.confirm/archive/delete`、`desire.*`、`reflect.apply/reject`、`strategy.retire`、`export`、`profile.reset`。

## 5. Prompt 段契约

- 段名：`【她的自我】`，固定位于「全局追加」之后、「意图倾向」之前；
- 生成函数：`buildSelfBlock(deps, { selfKey, contextWindow, settings }) → string | null`；
- 关闭或档案 `paused/archived` 时返回 `null`，prompt 与 v5.7 完全一致；
- 段内四行固定顺序：`你是谁` → `你最近记得` → `你现在想做` → `你学会的做法`；
- 裁剪：超预算先删「学会的做法」，再删「想做」至 1 条，再删「记得」至 1 条；档案与叙事永不删；
- 注入内容不得包含：用户姓名以外的用户画像、硬约束、工具权限、系统提示原文。

## 6. 审计契约

`avatar_self_events.action` 取值见第 2 节；`actor` 三态：

| actor | 场景 |
|---|---|
| `user` | 面板编辑、确认、删除、开关、导出、重置 |
| `self` | 抽取、反思、策略回写、主动发起、自发表达 |
| `system` | 迁移、到期归档、配额拦截、失败降级 |

`summary` ≤120 字，只写摘要，不写消息正文；每 selfKey 保留最近 1000 条，超出按 `created_at ASC` 删除。

## 7. 导出契约

```json
{
  "format": "wbfm-self-export",
  "version": 1,
  "exportedAt": "2026-11-28T10:00:00.000Z",
  "self": { "selfKey": "vrm:builtin:xuetuan", "profile": { } },
  "memories": [],
  "desires": [],
  "reflections": [],
  "strategies": []
}
```

- 不含聊天原文、密钥、设置全文；
- Markdown 版为「她的一页」：档案 + 叙事 + 最近 10 条记忆 + 心愿 + 策略；
- 导入为 P1：校验 `format/version`，按 `selfKey` 合并（同 id 跳过），写 `import` 审计。

## 8. 测试契约

| 层 | 文件 | 断言 |
|---|---|---|
| database | `migrations/v061-avatar-self.test.ts` | 6 表存在、幂等、`LATEST_SCHEMA_VERSION=61`、旧库升级不报错 |
| database | `repositories/pet/self/*.test.ts` | 建档、去重、状态机、上限裁剪、审计保留 |
| core | `self/__tests__/self-extract.test.ts` | 提示词含红线；解析拒绝用户事实；每回合 ≤3 条 |
| core | `self/__tests__/self-reflect.test.ts` | 触发条件、叙事长度、pending 不注入、回滚版本 +1 |
| core | `self/__tests__/self-strategy.test.ts` | EMA 升降、clamp、衰减、退役、上限 |
| core | `self/__tests__/self-prompt.test.ts` | 段位置、预算裁剪顺序、关闭时零输出 |
| core | `self/__tests__/self-initiative.test.ts` | 配额/间隔/静默/忽略降级 |
| web | `app/api/self/self-routes.test.ts` | 各端点状态码、校验、审计 |
| web | `features/self/self-panel.test.tsx` | 档案编辑、确认候选、回滚、危险区二次确认 |

## 9. 行数与边界

- `packages/core/src/self/` 每个文件 ≤300 行；超出按职责再拆；
- 不修改 `packages/shared/src/types/memory.ts` 的既有类型与语义；
- 不在 `memories` 表写入自我记忆；不在 `avatar_self_memories` 写入用户事实；
- 新 UI 放 `apps/web/src/features/self/`，不并入 `features/memory/`。
