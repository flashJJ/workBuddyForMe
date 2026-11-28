# v5.9 契约：陪得久（自我二期）

> 冻结对象：迁移 v062、shared 类型与常量、HTTP 接口、通知通道、审计、测试矩阵
> 关联：[选题](./README.md) · [规格](./spec.md) · [任务](./tasks.md)

## 1. 迁移契约

- 文件：`packages/database/src/migrations/v062-self-strategy-lock.ts`，导出 `migrateV062(db: Database): void`；
- 注册：`runner.ts` 追加 `{ version: 62, description: 'v5.9: 自我策略锁定与用户编辑时间（纯加法）', up: migrateV062 }`；
- `LATEST_SCHEMA_VERSION = 62`；纯加法、可重复执行、无数据回填。

### 1.1 DDL

```sql
ALTER TABLE avatar_self_strategies ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE avatar_self_strategies ADD COLUMN edited_at TEXT;
```

SQLite 的 `ADD COLUMN` 无 `IF NOT EXISTS`：实现需先读 `PRAGMA table_info(avatar_self_strategies)`，列已存在则跳过，保证重复执行幂等。

## 2. 共享类型契约

```ts
// packages/shared/src/types/self/index.ts
export const SELF_MEMORY_SOURCES = ['extract', 'reflect', 'relation', 'manual'] as const;

export const SELF_EVENT_ACTIONS = [
  // …保留 v5.8 全部取值
  'memory.relation',
] as const;

export interface SelfStrategy extends Timestamped {
  // …v5.8 字段
  /** 用户编辑过文案：反思 hints 不再覆盖 statement */
  locked: boolean;
  /** 最后一次用户编辑时间 */
  editedAt: string | null;
}

export interface SelfImportPayload {
  format: 'wbfm-self-export';
  version: 1;
  exportedAt?: string;
  self: {
    selfKey: string;
    displayName?: string;
    profile?: Partial<SelfProfile> | null;
  };
  memories?: SelfMemory[];
  desires?: SelfDesire[];
  strategies?: SelfStrategy[];
  /** 导出文件中的反思与审计：接收但忽略 */
  reflections?: unknown[];
  events?: unknown[];
}

export interface SelfImportResult {
  sourceSelfKey: string;
  imported: { memories: number; desires: number; strategies: number };
  skipped: { memories: number; desires: number; strategies: number };
  profileUpdated: boolean;
}
```

常量追加到 `packages/shared/src/constants/self/index.ts`：

| 常量 | 值 | 用途 |
|---|---|---|
| `SELF_IMPORT_MAX_BYTES` | `2 * 1024 * 1024` | 导入文件上限 |
| `SELF_IMPORT_MAX_MEMORIES` | `500` | 单次导入记忆上限 |
| `SELF_IMPORT_MAX_DESIRES` | `100` | 单次导入心愿上限 |
| `SELF_MEMORY_PAGE_SIZE` | `50` | 记忆列表每页条数 |
| `SELF_RELATION_DAILY_MAX` | `1` | 关系写入每日上限 |
| `SELF_RELATION_MIN_INTENSITY` | `0.6` | 情绪事件强度门槛 |
| `SELF_RELATION_IMPORTANCE` | `0.7` | 关系记忆重要度 |
| `SELF_STRATEGY_STATEMENT_MAX_CHARS` | `60` | 策略文案上限 |

## 3. HTTP 契约

沿用 `/api/self` 命名空间与 `{ error: { code, message } }` 错误包络。

### 3.1 新增

| 方法/路径 | 入参 | 出参 |
|---|---|---|
| `POST /api/self/import` | `SelfImportPayload` | `{ result: SelfImportResult }` |

错误码：

| 场景 | 状态码 | code |
|---|---|---|
| `format !== 'wbfm-self-export'` | 422 | `VALIDATION_ERROR` |
| `version !== 1` | 422 | `VALIDATION_ERROR` |
| 缺少 `self.selfKey` | 422 | `VALIDATION_ERROR` |
| 请求体超过 2MB | 422 | `VALIDATION_ERROR`（`details.reason='too_large'`） |
| 非 JSON | 422 | `VALIDATION_ERROR` |

### 3.2 修改

| 方法/路径 | 入参 | 变更 |
|---|---|---|
| `GET /api/self/memories` | 新增 `search?`、`sort=recent\|importance`、`offset?`；`limit` 默认 50 | 出参追加 `nextOffset: number \| null`；`total` 为过滤后总量 |
| `PATCH /api/self/strategies/[id]` | `{ statement?: string, locked?: boolean, status?: 'active' \| 'retired' }` | 出参 `{ strategy }`；`statement` 触发 `locked=1` 与 `edited_at` |
| `POST /api/chat/proactive` | `selfContext.channel?: 'bubble' \| 'notification'` | 仅影响审计，不影响配额 |

记忆排序语义：

- `recent`（默认）：`id DESC`；
- `importance`：`importance DESC, id DESC`；
- 分页统一用 `offset`（按当前排序的偏移），返回 `nextOffset`；`search` 对 `content` 做 LIKE 匹配（转义 `%` `_`）。

### 3.3 通知通道（桌面端）

`notify:show` 负载不变：

```ts
interface NotifyPayload { title: string; body: string } // title ≤60，body ≤200
```

- `registerNotifyIpc(ipc, ctor, options?: { onClick?: () => void })`：
  - `ctor` 返回对象若含 `on(event, listener)`，注册 `click` → `options.onClick?.()`；
  - 无 `on` 或注册抛错时静默降级；
- 渲染端调用：`window.wbfm.notify.show({ title, body })`；
- 浏览器无桥时退回气泡，不报错。

## 4. 审计契约

| action | actor | 场景 | summary |
|---|---|---|---|
| `import` | `user` | 导入成功 | `导入自我数据：记忆 x、心愿 y、策略 z（跳过 w）` |
| `memory.relation` | `self` | 关系/情绪写入 | 记忆正文（≤120 字） |
| `strategy.update` | `user` | 改文案/锁定/解锁/退役/恢复 | `更新：{statement}` / `锁定` / `解锁` / `退役` / `恢复` |

`initiative.send` 的 summary 追加通道：`{content}（通知）` 或 `{content}（气泡）`。

## 5. 测试契约

| 层 | 文件 | 断言 |
|---|---|---|
| database | `migrations/v062-self-strategy-lock.test.ts` | 列存在、默认 0/NULL、重复执行幂等、v61 旧库升级 |
| database | `repositories/pet/self/self-repo.test.ts` | locked/editedAt 读写、搜索与偏移分页查询 |
| core | `self/__tests__/self-import.test.ts` | 格式/版本校验、去重、空档案整份导入、非空只补空缺、幂等、上限 |
| core | `self/__tests__/self-relation.test.ts` | 每日 1 条、subjectKey 去重、强度门槛、未知里程碑跳过、不改情绪数值 |
| core | `self/__tests__/self-strategy.test.ts` | locked 后 hints 不覆盖 statement、解锁恢复覆盖、置信度仍更新 |
| web | `app/api/self/self-routes.test.ts` | 导入 200/422（含 too_large）、幂等、策略 PATCH、记忆 search/sort/offset |
| web | `features/self/self-panel.test.tsx` | 导入确认与摘要、搜索、加载更多、策略编辑/退役 |
| desktop | `notify-ipc.test.ts` | click 回调、非法负载 no-op、构造器抛错静默 |
| web | `features/chat/hooks/use-proactive-chat.test.tsx` | 可见气泡、隐藏通知、只走一条、通知失败静默 |

## 6. 行数与边界

- 导入放 `packages/core/src/self/import/`（`self-import.ts` / `self-import-apply.ts`），避免根目录超过 12 文件；
- 关系写入放 `packages/core/src/self/relation/`；
- 通知改动只碰 `apps/desktop/src/main/notify-ipc.ts` 与 `use-proactive-chat.ts`，不新增桌面窗口；
- 不修改 v5.8 导出格式既有字段语义，不修改操作者记忆与情绪/关系数值。
