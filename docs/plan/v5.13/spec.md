# v5.13 规格：情绪与关系归她所有

> 决策真源：`docs/plan/v5.13/README.md`
> 前置：v5.12.0 已发布，`LATEST_SCHEMA_VERSION = 63`，工作区干净
> 目标：把 `assistant_emotion_states` / `emotion_events` / `relationship_milestones` 的归属从助手改为 `selfKey`

## 1. 范围

做：

- 数据库 v64：三张表改为 `self_key` 归属，旧数据按规则合并回填。
- 情绪服务、里程碑服务、提示词情绪块、关系称呼闸门、每日检查点全部读当前 `selfKey`。
- 情绪面板、形象表情、关系等级面板改为全局；事件列表保留来源助手名。
- 备份 schema 10；旧档恢复兼容。
- 关系报告按当前形象聚合为一份关系。
- 单测、迁移测试、自测、E2E 同步。

不做：

- 不改情绪/关系数值算法与阈值。
- 不改助手人格、角色卡、对话存储。
- 不加新依赖，不引入向量检索。
- 不构建安装包，不打 tag（除非用户明确要求收口）。

## 2. 数据模型 v64

新增迁移：`packages/database/src/migrations/v064-self-emotion-ownership.ts`，在 `runner.ts` 追加：

```ts
{
  version: 64,
  description: 'v5.13: 情绪/关系/里程碑归属改为 selfKey（重建三表）',
  up: migrateV064,
}
```

### 2.1 selfKey 解析

```ts
function readSelfKey(db: Database): string {
  const row = db.prepare(`SELECT value FROM settings_kv WHERE key = 'voice'`).get() as
    | { value: string }
    | undefined;
  try {
    const id = JSON.parse(row?.value ?? '{}')?.avatarModelId;
    return typeof id === 'string' && id.trim() ? id : DEFAULT_AVATAR_MODEL_ID;
  } catch {
    return DEFAULT_AVATAR_MODEL_ID;
  }
}
```

### 2.2 状态表

```sql
CREATE TABLE self_emotion_states (
  self_key   TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

旧 `assistant_emotion_states` 多行合并规则：

1. 用 `emotionStateSchema.safeParse` 校验每行；坏行跳过。
2. 按 `0.6 × relation.intimacy + 0.4 × relation.trust` 选主行；同分取 `updated_at` 最新。
3. `relationship.highestLevelEver`、`relationship.levelFloor` 取所有行最大值。
4. `recentEvents` 合并所有行，按 `timestamp` 倒序，截断 `RECENT_EMOTION_EVENTS_LIMIT`。
5. `updatedAt` 取所有行最大；`counters`、`currentNeed`、`mood`、`relation`、`relationship` 其余字段取主行。
6. 无合法行则不写；读侧仍回落默认状态。
7. 写完后 `DROP TABLE assistant_emotion_states`。

### 2.3 情绪事件表

```sql
CREATE TABLE emotion_events_new (
  id           TEXT PRIMARY KEY,
  self_key     TEXT NOT NULL,
  assistant_id TEXT REFERENCES assistants(id) ON DELETE SET NULL,
  type         TEXT NOT NULL,
  source       TEXT NOT NULL,
  emotion      TEXT,
  intensity    REAL,
  message_id   TEXT REFERENCES messages(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL
);
```

复制时做外键净化：

```sql
INSERT INTO emotion_events_new (...)
SELECT id, @selfKey,
       CASE WHEN EXISTS (SELECT 1 FROM assistants a WHERE a.id = e.assistant_id)
            THEN e.assistant_id ELSE NULL END,
       type, source, emotion, intensity,
       CASE WHEN EXISTS (SELECT 1 FROM messages m WHERE m.id = e.message_id)
            THEN e.message_id ELSE NULL END,
       created_at
FROM emotion_events e;
```

然后 `DROP TABLE emotion_events`、`RENAME`，建索引：

```sql
CREATE INDEX idx_emotion_events_self ON emotion_events(self_key, created_at DESC);
CREATE INDEX idx_emotion_events_assistant ON emotion_events(assistant_id, created_at DESC);
```

### 2.4 关系里程碑表

```sql
CREATE TABLE relationship_milestones_new (
  id            TEXT PRIMARY KEY,
  self_key      TEXT NOT NULL,
  assistant_id  TEXT REFERENCES assistants(id) ON DELETE SET NULL,
  milestone_key TEXT NOT NULL,
  achieved_at   TEXT NOT NULL,
  payload_json  TEXT NOT NULL DEFAULT '{}'
);
```

同 key 去重取最早：

```sql
INSERT INTO relationship_milestones_new
SELECT 'milestone:' || @selfKey || ':' || rm.milestone_key,
       @selfKey,
       CASE WHEN EXISTS (SELECT 1 FROM assistants a WHERE a.id = rm.assistant_id)
            THEN rm.assistant_id ELSE NULL END,
       rm.milestone_key, rm.achieved_at, rm.payload_json
FROM relationship_milestones rm
WHERE rm.id = (
  SELECT id FROM relationship_milestones x
  WHERE x.milestone_key = rm.milestone_key
  ORDER BY x.achieved_at ASC, x.id ASC LIMIT 1
);
```

重建唯一索引与查询索引：

```sql
CREATE UNIQUE INDEX idx_milestone_unique ON relationship_milestones(self_key, milestone_key);
CREATE INDEX idx_milestone_self ON relationship_milestones(self_key, achieved_at);
```

## 3. 共享契约

`packages/shared/src/schemas/emotion/emotion.ts`：

```ts
export interface EmotionEventView {
  id: string;
  selfKey: string;
  assistantId: string | null; // 来源助手；助手删除后为 null
  type: EmotionPersistedEventType;
  source: EmotionEventSource;
  emotion: ExpressionTag | null;
  intensity: number | null;
  messageId: string | null;
  createdAt: string;
}
```

`packages/shared/src/schemas/chat/relationship.ts`：

```ts
export const relationshipMilestoneRecordSchema = z.object({
  id: z.string().min(1),
  selfKey: z.string().min(1),
  assistantId: z.string().min(1).nullable().default(null),
  milestoneKey: relationshipMilestoneKeySchema,
  achievedAt: z.string().datetime(),
  payload: relationshipMilestonePayloadSchema.default({}),
});
```

`packages/shared/src/backup.ts`：`CURRENT_BACKUP_SCHEMA_VERSION = 10`，注释说明 v10 的情绪/里程碑按 `selfKey`、旧档按当前形象归入。

## 4. 仓储层

### 4.1 情绪状态 `packages/database/src/repositories/emotion/emotion-state-repo.ts`

```ts
export interface EmotionStateRecord {
  selfKey: string;
  state: EmotionState;
  updatedAt: string;
}
export type EmotionStateEntry = EmotionStateRecord;

get(selfKey: string): EmotionStateRecord | null
list(): EmotionStateRecord[]
upsert(selfKey: string, state: EmotionState): EmotionStateRecord
delete(selfKey: string): boolean
```

表名改为 `self_emotion_states`，列 `self_key`；`list()` 按 `self_key ASC`。

### 4.2 情绪事件 `emotion-event-repo.ts`

```ts
add(selfKey: string, assistantId: string | null, input: AddEmotionEventInput): void
listBySelf(selfKey: string, limit = 20): EmotionEventRecord[]
listAll(): EmotionEventRecord[]
restoreOne(selfKey: string, assistantId: string | null, record: Omit<EmotionEventRecord, 'selfKey' | 'assistantId'>): void
deleteBySelf(selfKey: string): number
```

删除 `listByAssistant` / `deleteByAssistant`。`mapRow` 增加 `selfKey`、`assistantId` 可空。

### 4.3 里程碑 `packages/database/src/repositories/ops/relationship-milestone-repo.ts`

```ts
export interface AchieveMilestoneInput {
  selfKey: string;
  assistantId?: string | null;
  milestoneKey: string;
  achievedAt: string;
  payload?: Record<string, unknown>;
}

achieve(input): RelationshipMilestoneRecord | null   // id = `milestone:${selfKey}:${key}`
findBySelf(selfKey): RelationshipMilestoneRecord[]
listAll(): RelationshipMilestoneRecord[]
statsFor(selfKey): RelationshipMilestoneStats
deleteBySelf(selfKey): number
```

`statsFor`：

- `firstPositiveEventAt`：`MIN(created_at) FROM emotion_events WHERE self_key=? AND type IN ('praise','chat','comfort')`
- `collabDoneCount`：`COUNT(*) FROM agent_runs WHERE status='done'`（全局，不再按助手）

删除 `findByAssistant` / `listAssistantIds` / `deleteByAssistant`。

## 5. 服务层

### 5.1 `packages/core/src/emotion/emotion-service.ts`

```ts
export interface EmotionService {
  view(now?: number): EmotionState;
  viewWithEvents(eventLimit?: number, now?: number): EmotionView;
  record(assistantId: string, input: RecordEmotionInput, now?: number): EmotionState;
  setNeed(need: EmotionNeed, now?: number): EmotionState;
  reset(now?: number): EmotionState;
  runRelationshipCheckpoint(now?: number): void;
}
```

- `const selfKey = resolveSelfKey(deps)`（`../self/self-key`）。
- `record` 的 `assistantId` 只传入 `eventRepo.add(selfKey, assistantId, ...)` 与等级事件来源；状态 `upsert(selfKey, next)`。
- `addLevelEvents(selfKey, assistantId, events, now)`；检查点调用传 `null`。
- `runRelationshipCheckpoint` 遍历 `stateRepo.list()`，按 `row.selfKey` upsert。
- `reset` 调 `eventRepo.deleteBySelf`、`milestoneRepo.deleteBySelf`、`stateRepo.delete`。

### 5.2 `packages/core/src/emotion/milestone-service.ts`

```ts
export interface MilestoneService {
  list(): RelationshipMilestoneRecord[];
  evaluate(now?: number): RelationshipMilestoneRecord[];
  evaluateAll(now?: number): RelationshipMilestoneRecord[];
}
```

- `selfKey = resolveSelfKey(deps)`；`repo.findBySelf(selfKey)`。
- `evaluate` 调 `repo.achieve({ selfKey, assistantId: null, ... })`；达成来源不记助手（全局关系）。
- `evaluateAll` 保留进程内按日守卫，只评估一次；异常只告警。

### 5.3 门面 `packages/core/src/chat/turns/emotion-gate.ts`

```ts
viewEmotion(): EmotionState
viewEmotionDetail(eventLimit?: number): { state; events }
resetEmotion(): EmotionState
recordEventEmotion(assistantId, input): EmotionState   // 保留来源
runRelationshipCheckpoint(now?): void
```

### 5.4 提示词与回合

- `packages/core/src/chat/context/turn-context-assembly.ts:110` → `emotion.view()`。
- `packages/core/src/chat/context/assembly/prompt.ts:141-147` 不变：`emotionState` 已全局，称呼闸门仍用当前助手卡。
- `packages/core/src/chat/orchestrator/finalize/turn-finalize.ts:83` 不变：`record` 仍收 `assistantId`。
- `proactive-turn.ts` 若读取情绪，改为 `view()`；不传助手。

### 5.5 自我域读取收口

以下文件把 `listAll()` + 按 key 去重改为 `findBySelf(selfKey)`，只读当前形象：

- `packages/core/src/self/temporal/self-time.ts:39`
- `packages/core/src/self/temporal/self-review.ts:48`
- `packages/core/src/self/temporal/self-timeline.ts:50`
- `packages/core/src/self/relation/self-relation.ts:79-90`（里程碑）与 `119-123`（事件改 `listBySelf(selfKey, 20)`）

## 6. API

新增：

- `apps/web/src/app/api/self/emotion/route.ts`
  - `GET ?events=N`：`services.orchestrator.viewEmotionDetail(N)`；无 `events` 返回 `viewEmotion()`。
  - `DELETE`：`services.orchestrator.resetEmotion()`。
- `apps/web/src/app/api/self/milestones/route.ts`
  - `GET`：`services.relationshipMilestones.evaluate()` 后返回 `list()`。

删除：

- `apps/web/src/app/api/assistants/[id]/emotion/route.ts`
- `apps/web/src/app/api/assistants/[id]/relationship/milestones/route.ts`

保留：

- `apps/web/src/app/api/assistants/[id]/emotion/event/route.ts`（剧情 praise/comfort，带来源助手）。

审计全仓引用，确保没有其他调用方；E2E 与 hooks 一并改。

## 7. 前端

- `apps/web/src/features/settings/dialog/emotion-panel.tsx`
  - 删除助手选择器、`useAssistants`、`hydrated`、`SimpleSelect`、`Label`。
  - 直接渲染 `<EmotionDetailView />`。
- `apps/web/src/features/settings/dialog/emotion-detail-view.tsx`
  - 去掉 `assistantId` prop；请求 `/api/self/emotion?events=10`；重置 `DELETE /api/self/emotion`。
  - 事件行显示来源助手名（`useAssistants` 映射 `event.assistantId`，为空不显示）。
- `apps/web/src/features/avatar/expression/use-emotion-expression.ts`
  - `useEmotionState(messages, proactiveContent?)`，请求 `/api/self/emotion`；删除 `assistantId` 参数。
  - 同步 `use-chat-events.ts`、`use-chat-pet-relay.ts` 调用。
- `apps/web/src/features/settings/dialog/relationship-level-view.tsx`
  - 保留 `assistantId` 仅用于查当前助手角色卡称呼；情绪/等级请求改 `/api/self/emotion`；里程碑 hook 改全局。
- `apps/web/src/lib/hooks/assistant/use-relationship-milestones.ts`
  - 改为 `useRelationshipMilestones(enabled)`，请求 `/api/self/milestones`。
- `packages/shared/src/i18n/messages/settings.ts`
  - zh：`reset` → `重置她的情绪`，`resetTitle` → `重置她的情绪与关系？`，`resetConfirm` → 清空她的心情、亲密度、信任度、全部互动记录与共同里程碑；助手本身不会被删除。
  - en 同步。
  - 删除未再使用的 `assistant` / `noAssistant`（zh/en 同文件）。

## 8. 备份

### 8.1 导出 `packages/core/src/backup/export/export.ts:185-202`

```ts
const eventsBySelf = new Map<string, EmotionEventView[]>();
for (const event of emotionEventRepo.listAll()) {
  const list = eventsBySelf.get(event.selfKey) ?? [];
  list.push(event);
  eventsBySelf.set(event.selfKey, list);
}
const records = emotionStateRepo.list().map((record) => ({
  ...record,
  events: eventsBySelf.get(record.selfKey) ?? [],
}));
```

`emotion.json` 条目：`{ selfKey, state, updatedAt, events[] }`；事件含 `selfKey`、`assistantId`。

### 8.2 恢复 `restore-emotion.ts`

```ts
export interface EmotionTrackEntry {
  selfKey?: string;        // v10
  assistantId?: string;    // v1–v9
  state: unknown;
  updatedAt?: string;
  events?: EmotionEventEntry[];
}

export function restoreEmotionStates(
  db: DatabaseInstance,
  entries: EmotionTrackEntry[],
  currentSelfKey: string,
): { imported: number; skipped: number }
```

- 有效 selfKey：`entry.selfKey ?? currentSelfKey`。
- 同 selfKey 多条：按 2.2 的合并规则选主行（旧档多助手条目收敛为一份）。
- `INSERT OR IGNORE INTO self_emotion_states`。
- 事件：`self_key` 用有效值；`assistant_id` 仅当助手存在，否则 null；`message_id` 仅当消息存在，否则 null。
- 旧事件条目无 `selfKey` 时按有效 selfKey 补。

`restore.ts:192` 调用处传 `resolveSelfKey(deps)`。

### 8.3 里程碑 `restore-milestones.ts`

```ts
restoreRelationshipMilestones(
  db: DatabaseInstance,
  entries: unknown[],
  currentSelfKey: string,
): MilestoneRestoreCounts
```

- `selfKey = raw.selfKey ?? currentSelfKey`。
- 旧记录无 `selfKey` 时把 id 重写为 `milestone:${selfKey}:${milestoneKey}`。
- `assistant_id` 不存在则 null；`INSERT OR IGNORE`。

`restore.ts:214` 同步传 `resolveSelfKey(deps)`。

## 9. 关系报告

`apps/web/src/app/api/relationship-report/route.ts`：

- `const selfKey = resolveSelfKey(services)`。
- 只取当前形象：`states.filter(s => s.selfKey === selfKey)`；事件/里程碑按 `selfKey` 过滤。
- 聚合入参映射为单一对象：
  - `states: [{ assistantId: selfKey, name: selfProfile?.displayName ?? selfKey, state }]`
  - `events: events.map(e => ({ ...e, assistantId: selfKey }))`
  - `milestones: milestones.map(m => ({ ...m, assistantId: selfKey }))`
- `excludeAssistantIds` 仍保留，过滤的是 selfKey。
- `relationship-report-html-labels.ts`：`unlock` 改为「等级触达」/`Level reached`，其余不变。

## 10. 测试与门禁

新增：

- `packages/database/src/migrations/v064-self-emotion-ownership.test.ts`
  - v63 库造 2 个助手、2 行状态（不同分/时间）、3 条事件、同 key 里程碑；迁移后断言：
    - 只有 1 行 `self_emotion_states`，取高分状态；
    - `highestLevelEver`/`levelFloor` 取最大；
    - 事件全部 `self_key=@selfKey`，`assistant_id` 保留；
    - 里程碑按 key 去重取最早，唯一索引生效。
  - 删除助手后事件/里程碑保留，`assistant_id` 变 null。

更新：

- 所有 `LATEST_SCHEMA_VERSION` 断言 `63 → 64`（`packages/database/src/**/*.test.ts`）。
- `emotion-state-repo.test.ts`、`emotion-event-repo.test.ts`、`relationship-milestone-repo.test.ts`。
- `emotion-service.test.ts`、`emotion-relationship-service.test.ts`、`milestone-service.test.ts`。
- `restore-emotion.test.ts`、`restore-milestones.test.ts`：新档往返 + 旧档 `assistantId` 兼容。
- `self-relation.test.ts`：`emotions.add(selfKey, assistantId, ...)`；`milestones.achieve({ selfKey, ... })`。
- `self-time/self-review/self-timeline/selftest-temporal`：断言从「跨助手去重」改为「按当前 selfKey」。
- `tests/e2e/relationship-v20.spec.ts`：改用 `/api/self/milestones`；如需情绪状态用 `/api/self/emotion`。
- 相关 web 面板测试与 MSW stub（`node scripts/check-msw.mjs --update` 仅在门禁要求时执行）。

验证命令：

```bash
pnpm --filter @wbfm/database test
pnpm --filter @wbfm/core test
pnpm --filter @wbfm/web test
pnpm check
pnpm selftest
pnpm eval:self
```

## 11. 验收标准

- 任意助手回合记录情绪后，切到另一助手读到同一 `EmotionState`。
- 重置一次后，所有助手读到的情绪与关系归零，共同里程碑清空。
- 关系等级称呼闸门在 B 助手按 A 助手积累的等级解锁。
- 删除 A 助手不删除她的情绪/里程碑，事件来源置空。
- 旧备份（schema ≤9）恢复后只有一份当前形象关系；新备份（10）按 selfKey 往返。
- 关系报告只出现一行「她」的关系，事件趋势与打扰率不变。
- `pnpm check`、`pnpm selftest`、`pnpm eval:self` 全绿。

## 12. 审批

本规格需要用户确认后才能进入实现。确认后按 `docs/plan/v5.13/tasks.md` 的 M1–M5 顺序执行，每完成一个里程碑跑对应测试，最后统一跑全量门禁。
