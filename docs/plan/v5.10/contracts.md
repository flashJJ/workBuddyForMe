# v5.10 契约：记得住日子（时间感与纪念）

> 冻结对象：迁移 v063、shared 类型与常量、仓储方法、HTTP 接口、提示词注入、审计、测试矩阵
> 关联：[选题](./README.md) · [规格](./spec.md) · [任务](./tasks.md)

## 1. 迁移契约

- 文件：`packages/database/src/migrations/v063-self-dates.ts`，导出 `migrateV063(db: Database): void`；
- 注册：`runner.ts` 追加 `{ version: 63, description: 'v5.10: 自我纪念日（纯加法）', up: migrateV063 }`；
- `LATEST_SCHEMA_VERSION` 由 `MIGRATIONS` 末项推导为 63；
- `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`，天然幂等，无数据回填。

### 1.1 DDL

```sql
CREATE TABLE IF NOT EXISTS avatar_self_dates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  self_key TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'custom',
  title TEXT NOT NULL,
  month INTEGER NOT NULL,
  day INTEGER NOT NULL,
  year INTEGER,
  lead_days INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_announced_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_self_dates_scope
  ON avatar_self_dates(self_key, enabled, month, day);
CREATE INDEX IF NOT EXISTS idx_self_dates_kind
  ON avatar_self_dates(self_key, kind);
```

## 2. 共享类型契约

```ts
// packages/shared/src/types/self/index.ts
export const SELF_DATE_KINDS = ['birthday', 'anniversary', 'custom'] as const;
export type SelfDateKind = (typeof SELF_DATE_KINDS)[number];

export const SELF_EVENT_ACTIONS = [
  // …保留 v5.9 全部取值
  'date.create',
  'date.update',
  'date.delete',
  'date.remind',
  'review.remind',
] as const;

export interface SelfDate extends Timestamped {
  id: string;
  selfKey: string;
  kind: SelfDateKind;
  title: string;
  month: number;
  day: number;
  /** 起始年；为空时只记月日，不算第 N 个 */
  year: number | null;
  leadDays: number;
  enabled: boolean;
  /** 最近一次提醒对应的发生日（本地 YYYY-MM-DD） */
  lastAnnouncedOn: string | null;
}

export interface SelfDateView extends SelfDate {
  /** 距离下一次发生日的自然日差；停用或未来起始年为 null */
  daysUntil: number | null;
  /** 第 N 个；无 year 时 null */
  ordinal: number | null;
  /** 下一次发生日（本地 YYYY-MM-DD）；停用或未来起始年为 null */
  nextOn: string | null;
}

export type SelfTimelineKind = 'profile' | 'milestone' | 'memory' | 'date';

export interface SelfTimelineEntry {
  id: string;
  kind: SelfTimelineKind;
  at: string;
  title: string;
  refKind: string | null;
  refId: string | null;
}

export interface SelfTemporalOverview {
  daysTogether: number;
  lastChatAt: string | null;
  nextDate: SelfDateView | null;
  weekly: {
    memories: number;
    milestones: number;
    initiatives: number;
    replies: number;
  };
}
```

导入载荷与结果（改动处）：

```ts
export interface SelfImportPayload {
  // …v5.9 字段
  dates?: Array<Pick<SelfDate, 'kind' | 'title' | 'month' | 'day' | 'year' | 'leadDays' | 'enabled'>>;
}

export interface SelfImportResult {
  sourceSelfKey: string;
  imported: { memories: number; desires: number; strategies: number; dates: number };
  skipped: { memories: number; desires: number; strategies: number; dates: number };
  profileUpdated: boolean;
}
```

### 2.1 常量

```ts
// packages/shared/src/constants/self/index.ts
/** 每个 selfKey 最多纪念日条数（含停用） */
export const SELF_DATE_MAX_TOTAL = 20;
/** 标题字符上限 */
export const SELF_DATE_TITLE_MAX_CHARS = 40;
/** 提前提醒天数上限 */
export const SELF_DATE_LEAD_DAYS_MAX = 7;
/** 时间线默认/最大分页 */
export const SELF_TIMELINE_PAGE_SIZE = 20;
export const SELF_TIMELINE_MAX_LIMIT = 100;
/** 时间线纳入记忆的最低重要度 */
export const SELF_TIMELINE_MEMORY_MIN_IMPORTANCE = 0.6;
/** 时间块最多行数与字符上限（固定两行，超出自检失败） */
export const SELF_TIME_BLOCK_MAX_LINES = 2;
export const SELF_TIME_BLOCK_MAX_CHARS = 80;
/** 回顾窗口（天） */
export const SELF_REVIEW_WINDOW_DAYS = 7;
/** 纪念日提醒独立日额度 */
export const SELF_DATE_REMIND_DAILY_MAX = 1;
/** 周回顾每周上限 */
export const SELF_REVIEW_WEEKLY_MAX = 1;
```

## 3. 仓储契约

### 3.1 日期仓储

`packages/database/src/repositories/pet/self/self-date-repo.ts`：

```ts
export interface SelfDateAddFields {
  selfKey: string;
  kind: SelfDateKind;
  title: string;
  month: number;
  day: number;
  year?: number | null;
  leadDays?: number;
  enabled?: boolean;
}

export interface SelfDateUpdateFields {
  kind?: SelfDateKind;
  title?: string;
  month?: number;
  day?: number;
  year?: number | null;
  leadDays?: number;
  enabled?: boolean;
}

export function createSelfDateRepository(db: DatabaseInstance) {
  return {
    list(selfKey: string, limit?: number): SelfDate[];          // 默认 50，按 month/day 升序
    findById(id: string): SelfDate | null;
    add(fields: SelfDateAddFields): SelfDate;
    update(id: string, fields: SelfDateUpdateFields): SelfDate | null;
    remove(id: string): boolean;
    count(selfKey: string): number;                              // 含停用
    findByTitleMonthDay(selfKey, title, month, day): SelfDate | null;
    markAnnounced(id: string, on: string): void;                 // 写 last_announced_on
  };
}
```

- `self-repo.ts` 门面追加 `dates: createSelfDateRepository(db)` 与 `export *`；
- `self-mappers.ts` 追加 `SelfDateRow` / `mapSelfDate`（`id` → `String(row.id)`，`enabled` → `=== 1`）。

### 3.2 会话仓储

`packages/database/src/repositories/chat/conversation-repo.ts` 追加：

```ts
/** 除当前会话外最近一次发消息时间；无其他会话返回 null */
latestMessageAtExcept(conversationId: string | null): string | null;
```

SQL 语义：`SELECT MAX(last_message_at) FROM conversations WHERE last_message_at IS NOT NULL AND id <> ?`。

## 4. HTTP 契约

### 4.1 纪念日

| 方法/路径 | 入参 | 出参 |
|---|---|---|
| `GET /api/self/dates` | `selfKey?` | `{ dates: SelfDateView[] }`（含停用，按 daysUntil 升序） |
| `POST /api/self/dates` | `selfDateCreateSchema` | `{ date: SelfDateView }` |
| `PATCH /api/self/dates/[id]` | `selfDatePatchSchema`（至少一个字段） | `{ date: SelfDateView }` |
| `DELETE /api/self/dates/[id]` | — | `{ deleted: true }` |

错误码：

| 场景 | 状态码 | code |
|---|---|---|
| `title` 为空或超 40 字 | 422 | `VALIDATION_ERROR` |
| `month/day` 非法或该月无此日 | 422 | `VALIDATION_ERROR` |
| `leadDays` 不在 0–7 | 422 | `VALIDATION_ERROR` |
| 超过 20 条 | 422 | `VALIDATION_ERROR`（`details.reason='limit'`） |
| `id` 不存在 | 404 | `NOT_FOUND` |

### 4.2 时间线

| 方法/路径 | 入参 | 出参 |
|---|---|---|
| `GET /api/self/timeline` | `selfKey?`、`limit?`（1–100，默认 20）、`offset?`（≥0） | `{ entries: SelfTimelineEntry[], total: number, nextOffset: number \| null }` |

### 4.3 概览扩展

`GET /api/self` 出参追加：

```ts
{
  profile, counts, settings,
  temporal: SelfTemporalOverview
}
```

### 4.4 导出/导入

- `GET /api/self/export`：JSON 快照追加 `dates`；
- `POST /api/self/import`：接受可选 `dates`，结果 `imported.dates` / `skipped.dates`；
- 旧文件（无 `dates`）导入结果 `dates` 计数为 0；
- 导入去重键：`title + month + day`，重复跳过，不覆盖。

## 5. 审计契约

| action | actor | targetKind | targetId | summary |
|---|---|---|---|---|
| `date.create` | `user` | `date` | 日期 id | 标题 |
| `date.update` | `user` | `date` | 日期 id | 标题 |
| `date.delete` | `user` | `date` | 日期 id | 标题 |
| `date.remind` | `self` | `date` | 日期 id | `标题（当天）` 或 `标题（提前 N 天）` |
| `review.remind` | `self` | `review` | 周一日期 `YYYY-MM-DD` | `周回顾（周一日期）` |

- 导入不逐条写审计，只在 `import` 摘要追加「日期 N 条」；
- 提醒被第 1/2 步闸门挡住时沿用 `initiative.blocked`，不另写 `date.*`；
- 心愿日额度统计 `initiative.send` + `review.remind`；最小间隔取两者中最近一条；
- 纪念日提醒只统计 `date.remind`，不计入心愿额度。

## 6. 提示词与注入契约

### 6.1 自我块

```ts
buildSelfBlock(deps, {
  selfKey?, contextWindow?, settings?,
  /** v5.10：用于排除当前会话，计算「上次聊天」 */
  conversationId?: string,
}): string | null
```

渲染顺序与格式（`\n` 分隔）：

```
【她的自我】以下是你自己的记忆与心事（第一人称，属于你，不是关于用户的事实）。
- 此刻：2026-11-28 星期五；你们一起走到第 45 天；上次聊天在 3 天前。
- 临近的日子：12 月 01 日「她的生日」还有 3 天（第 2 个）。
- 你是谁：…
```

规则：

- 「此刻」恒有；「上次聊天」分句仅在传入 `conversationId` 且存在其他会话时出现；
- 「临近的日子」仅 7 天内且有启用记录时出现，最多一条；
- 两行文字长度合计 ≤ `SELF_TIME_BLOCK_MAX_CHARS`（80 字），超长直接截断标题；
- 时间行不参与预算裁剪；关闭自我、档案缺失或非 active 时整块为 null。

### 6.2 主动发起

`claimSelfInitiative` 结果改为判别联合：

```ts
export type ClaimSelfInitiativeResult =
  | { ok: true; source: 'desire'; desire: SelfDesire; prompt: string }
  | { ok: true; source: 'date'; date: SelfDateView; prompt: string }
  | { ok: true; source: 'review'; weekly: SelfTemporalOverview['weekly']; prompt: string }
  | { ok: false; reason: InitiativeBlockedReason };
```

- 判定顺序：总开关 → 安全静默 → 纪念日（独立额度）→ 心愿闸门 → 周回顾（占额度）→ 心愿；
- 日期分支不占心愿日额度、不受最小间隔与忽略冷却；同日最多 1 条（`date.remind` 计数）；
- 周回顾只在本周周一触发，占用心愿日额度与最小间隔；本周已有 `review.remind` 时跳过；
- 提示词常量：`SELF_DATE_PROMPT_PREFIX`（当天）、`SELF_DATE_LEAD_PROMPT_PREFIX`（提前）、`SELF_REVIEW_PROMPT_PREFIX`（周一回顾）；
- 现有调用方（`/api/chat/proactive`）只读 `claim.prompt`，无需分支即可兼容；
- 现有针对 `claimSelfInitiative` 的精确对象断言需补 `source: 'desire'`。

## 7. 面板契约

| 区块 | 位置 | 数据 | 测试 id |
|---|---|---|---|
| 这一周 | 档案卡下方 | `overview.temporal` | `self-review-card` |
| 她记得的日子 | 记忆列表上方 | `GET /api/self/dates` | `self-date-list` |
| 添加日期 | 日期卡内联表单 | `POST /api/self/dates` | `self-date-add` |
| 时间线 | 策略列表下方，默认折叠 | `GET /api/self/timeline` | `self-timeline` / `self-timeline-more` |

i18n 键：`self.review.*`、`self.dates.*`、`self.timeline.*`，中英同步。

## 8. 测试矩阵

| 层 | 文件 | 覆盖 |
|---|---|---|
| database | `migrations/v063-self-dates.test.ts` | 建表、默认值、重复执行、v62 旧库升级 |
| database | `repositories/pet/self/self-repo.test.ts` | 日期 CRUD、排序、`findByTitleMonthDay`、`markAnnounced` |
| core | `self/__tests__/temporal/self-time.test.ts` | 第 1 天、跨天、跨年、无其他会话、无档案 |
| core | `self/__tests__/temporal/self-date.test.ts` | 2/29、12/31、未来起始年、第 N 个、校验 |
| core | `self/__tests__/temporal/self-timeline.test.ts` | 合并顺序、重要度过滤、分页 |
| core | `self/__tests__/temporal/self-review.test.ts` | 7 天窗口计数 |
| core | `self/__tests__/self-initiative.test.ts` | 日期优先、独立日额度、不占心愿额度、周一回顾、每周去重、`source` 断言 |
| web | `app/api/self/self-routes-v510.test.ts` | 日期 CRUD、limit、404、时间线分页、`temporal`、导入导出含 dates |
| web | `features/self/self-panel-v510.test.tsx` | 回顾卡、日期添加/启停/删除确认、时间线加载更多 |
| eval | `scripts/eval/eval-self.mjs` + `fixtures/self/date-samples.json` | 日期纯函数样例 + API 用例 |

迁移测试同步：现有 48 个迁移测试中的 `LATEST_SCHEMA_VERSION` 断言改为 63，`applied` 数组末尾追加 63。

## 9. 兼容与降级

- `v063` 纯加法：旧库升级只多一张空表，备份格式不变；
- 关闭 `selfMemoryEnabled`：不注入时间块、不写任何日期关联数据（日期记录保留，仅不展示新注入）；
- 关闭 `selfInitiativeEnabled`：不提醒，但日期 CRUD 与时间线可用；
- 无自我档案：面板仍可打开；日期接口按需建档或返回空列表（与 v5.9 记忆列表口径一致）；
- 浏览器环境：无通知能力时提醒退回气泡，与服务端无关；
- 导出文件向后兼容：`version: 1` + 可选 `dates`，旧客户端忽略未知字段。
