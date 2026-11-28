# v5.10 规格：记得住日子（时间感与纪念）

> 冻结对象：时间块注入、纪念日模型、提醒窗口、时间线合并、每周回顾、导出/导入
> 关联：[选题](./README.md) · [契约](./contracts.md) · [任务](./tasks.md)

## 1. 设计原则

| 原则 | 含义 | 落地约束 |
|---|---|---|
| 说得准 | 日期、天数、星期必须准确 | 日期纯函数集中一处；`now` 可注入；本地时区；跨年/闰日固定用例 |
| 不抢戏 | 时间只是背景，不替代对话 | 时间块最多 2 行；不主动罗列日程；只在自然时提到 |
| 记得住 | 用户交给她记的日子不会丢 | 落库、可编辑、可启停、随自我导出/导入迁移 |
| 提前一点 | 纪念日不是当天才想起 | 支持提前 0–7 天；同一年只提醒一次 |
| 不打扰 | 提醒有明确的上限 | 纪念日独立日额度 1 条；周回顾每周 1 次并占心愿额度；全部复用勿扰/安静/专注/睡眠闸门 |
| 只读不改写 | 时间线聚合不复制数据 | 不新增时间线表；来源都是既有行，删除来源即消失 |

## 2. 数据变更（`v063`）

纯加法，只新增一张表：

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

- `kind`：`birthday` | `anniversary` | `custom`；
- `month/day`：公历月日；`year` 可空，有值时用于计算「第 N 个」并过滤未来起始年；
- `lead_days`：0–7，0 表示只在当天；默认 1（提前一天）；
- `last_announced_on`：最近一次提醒对应的**发生日**（本地 `YYYY-MM-DD`），用于同一年去重；
- 不改既有 6 张自我表，不新增时间线表。

### 2.1 shared 类型调整

| 位置 | 变更 |
|---|---|
| `SELF_DATE_KINDS` | 新增：`birthday` / `anniversary` / `custom` |
| `SELF_EVENT_ACTIONS` | 追加 `date.create` / `date.update` / `date.delete` / `date.remind` |
| `SelfDate` | 新增实体类型（见契约 §2） |
| `SelfDateView` | `SelfDate` + `daysUntil: number \| null` + `ordinal: number \| null` |
| `SelfTimelineEntry` | 时间线条目（`kind`: `profile` / `milestone` / `memory` / `date`） |
| `SelfTemporalOverview` | 面板时间信息（相处天数、上次聊天、下一个日子、本周统计） |
| `SelfImportPayload` | 可选 `dates?: SelfDate[]`；`SelfImportResult.imported/skipped` 增加 `dates` |

## 3. 时间感注入（S1）

### 3.1 注入位置

沿用 v5.8 的自我块，不新增 system 区块：`buildSelfBlock` 渲染顺序改为

```
【她的自我】…
- 此刻：2026-11-28 星期五；你们一起走到第 45 天；上次聊天在 3 天前。
- 临近的日子：12 月 01 日「她的生日」还有 3 天（第 2 个）。
- 你是谁：…
- 你最近记得：…
```

- 「此刻」行恒定存在（只要自我块存在）；
- 「临近的日子」行只在 7 天内存在已启用纪念日时出现，取最近的一条；
- 两行不参与预算裁剪；裁剪顺序仍是策略 → 心愿 → 记忆；
- 关闭 `selfMemoryEnabled`、未建档或档案非 active 时整块不注入（与 v5.9 一致）。

### 3.2 口径

| 字段 | 口径 |
|---|---|
| 今天 | 本地时区 `YYYY-MM-DD 星期X`；星期用「一…日」，不依赖系统 locale |
| 相处起点 | 优先关系里程碑 `day_1.achievedAt`；没有则用自我档案 `createdAt` |
| 相处天数 | 按自然日差 +1（起点当天为第 1 天），不做 24 小时折算 |
| 上次聊天 | 除当前会话外，`conversations.last_message_at` 的最大值；无其他会话或未传 `conversationId` 时省略该分句 |
| 距今表述 | 0 天=`今天`、1 天=`昨天`、≥2 天=`N 天前` |
| 临近日子 | 启用记录中 `0 ≤ daysUntil ≤ 7` 的最近一条；当天写「就是今天」 |

### 3.3 边界

- 跨年：12 月 31 日查 1 月 1 日的纪念日，`daysUntil=1`，按明年的发生日算「第 N 个」；
- 2 月 29 日：平年回落到 2 月 28 日提醒，闰年按 2 月 29 日；
- 未来起始年：`year` 大于当前年时，在起始年之前不提醒、不计入临近；
- `day_1` 里程碑缺失但档案存在：相处天数从档案创建日算，不显示「认识」措辞差异。

## 4. 纪念日管理（S2）

### 4.1 校验

| 字段 | 规则 |
|---|---|
| `kind` | 三选一，缺省 `custom` |
| `title` | 去空白后 1–40 字 |
| `month` | 1–12 整数 |
| `day` | 1–31，且必须是该月合法日期（2 月 29 允许） |
| `year` | 可空；1900–2100；不得晚于当前年 +1 |
| `leadDays` | 0–7 整数，缺省 1 |
| `enabled` | 布尔，缺省 true |

- 同一 `selfKey` 最多 20 条（含停用）；超出返回 422 `details.reason='limit'`；
- 允许同月同日多条（例如两个人生日），不做日期唯一约束；
- 删除是硬删除，返回 `{ deleted: true }`；面板删除前必须确认。

### 4.2 排序与展示

- 列表按「距离下一次发生日的天数」升序，其次按 `month/day`；
- 每条显示：标题、`M 月 D 日`、还有 N 天或今天、第 N 个（有 `year` 时）、启停开关、编辑、删除；
- 停用记录不参与提醒与「临近的日子」，仍在列表中灰显；
- 面板不提供月历网格（Non-Goal）。

## 5. 纪念日提醒（S3）

### 5.1 触发顺序

主动发起按固定顺序判定，先命中先返回：

| 顺序 | 分支 | 闸门 |
|---|---|---|
| 1 | 总开关 | `selfMemoryEnabled` / `selfInitiativeEnabled` / 档案 active，否则 blocked |
| 2 | 安全静默 | `quiet` / `focus` / `sleeping` / 勿扰时段，否则 blocked |
| 3 | **纪念日** | 独立日额度：当天 `date.remind` < 1；命中当天或提前窗口且本年未提醒 |
| 4 | 心愿闸门 | 忽略冷却、`selfInitiativeDailyLimit`、`selfInitiativeMinGapMinutes` |
| 5 | **周回顾** | 仅周一；本周未写过 `review.remind`；近 7 天至少一项活动 > 0 |
| 6 | 心愿 | 原有 `pickActionable` 逻辑 |

- 纪念日**不占**心愿日额度、不受心愿最小间隔与忽略冷却影响，但同一天最多 1 条；
- 周回顾**占用**心愿日额度与最小间隔（与心愿共用第 4 步闸门），每周最多 1 次；
- 纪念日与周回顾都不执行工具，只生成一句开口；
- 被第 1/2 步挡住时写 `initiative.blocked`；第 4 步挡住时保留原有 blocked 原因。

日期分支具体步骤：

1. 查启用日期中 `daysUntil ≤ leadDays` 的记录，按 `daysUntil` 升序取第一条；
2. 若该记录 `last_announced_on` 等于本次发生日，跳过并继续找下一条；
3. 若当天 `date.remind` 已达到 1 条，直接不进入日期分支；
4. 命中则写 `last_announced_on`、审计 `date.remind`，返回日期分支结果；
5. 没有命中则继续第 4 步心愿闸门。

### 5.2 文案

| 场景 | 提示词要求 |
|---|---|
| 当天 | 「今天是 M 月 D 日，是『标题』（第 N 个）。用一句自然的话提起，不列清单、不执行任务。」 |
| 提前 | 「还有 N 天是『标题』。可以轻轻提一句，不要催，也不要现在准备礼物或任务。」 |

- 提示词只描述「说什么」，不包含工具调用；
- 没有 `year` 时不提「第 N 个」；
- 提醒失败（模型/网络）沿用主动发起的静默策略，不阻断对话。

### 5.3 去重与重置

- `last_announced_on` 存发生日（例如 `2026-12-01`），下一年发生日不同，自然可再次提醒；
- 独立日额度用 `date.remind` 审计按本地日统计，防止同一天两个纪念日各说一次；
- 用户忽略或关闭后不补发：发生日已写入 `last_announced_on`，下一次要等下一年；
- 用户关闭再开启记录、或修改月日，视为新的提醒对象，不清空 `last_announced_on`（避免改标题后重复提醒）；
- 删除记录即不再提醒。

## 6. 时间线（S4）

### 6.1 来源

| 来源 | 时间 | 标题 | 过滤 |
|---|---|---|---|
| 档案 | `profile.createdAt` | 「她来到你身边」 | 仅 active/paused 档案 |
| 关系里程碑 | `achievedAt` | 既有中文标签（day_1 / day_30 / day_100 / day_365 / collab_10 / collab_50） | 只收有标签的 key |
| 纪念日 | `createdAt` | 「记下了『标题』」 | 含停用，标注状态 |
| 自我记忆 | `occurredAt ?? createdAt` | 记忆正文 | `status=active` 且 `importance ≥ 0.6` |

- 不复制数据，只读聚合；来源删除后条目自然消失；
- 同一条目只出现一次，`id` 为 `来源:主键`。

### 6.2 合并与分页

- 全量候选合并后按时间倒序（同时间按 `id` 稳定排序），再按 `limit`（默认 20，最大 100）+ `offset` 切片；
- 返回 `{ entries, total, nextOffset }`；
- 数据量上限：里程碑 ≤6、日期 ≤20、记忆取最近 200 条参与合并，避免全表扫描。

## 7. 每周回顾（S5）

### 7.1 面板数据

`GET /api/self` 的 `temporal` 字段返回：

| 字段 | 口径 |
|---|---|
| `daysTogether` | 与时间块同一函数 |
| `lastChatAt` | 最近一次会话 `last_message_at`（不排除当前） |
| `nextDate` | 30 天内最近的启用纪念日；没有则 null |
| `weekly.memories` | 近 7 天新增自我记忆（任意状态） |
| `weekly.milestones` | 近 7 天达成的关系里程碑 |
| `weekly.initiatives` | 近 7 天 `initiative.send` 条数（不含纪念日与回顾） |
| `weekly.replies` | 近 7 天 `initiative.replied` 条数 |

全部本地统计，不调用模型；面板「这一周」卡片展示 4 个数字 + 相处天数 + 下一个日子。

### 7.2 周一主动说起

- 仅本地时间周一触发，错过不补（周二不再补说）；
- 判定顺序在纪念日之后、心愿之前，占用心愿日额度与最小间隔；
- 本周（周一 00:00 起）已有 `review.remind` 审计则跳过；
- 近 7 天 `memories + milestones + initiatives + replies === 0` 时跳过，不硬编「这周什么都没做」；
- 提示词只给统计要点，要求挑一件具体的事自然说起，不念数字、不做周报、不执行任务；
- 审计 `review.remind`，`summary` 写入本周周一日期（`YYYY-MM-DD`）用于去重。

## 8. 导出/导入（S6）

- 导出快照追加 `dates`（含停用记录），格式仍为 `wbfm-self-export` / `version: 1`；
- 导入时 `dates` 缺省视为空数组，旧文件可直接导入；
- 去重键：`title + month + day`（同 `selfKey` 内）；重复跳过，不覆盖本地记录；
- 导入上限与记忆一致：最多 500 条日期（防御异常文件）；
- `SelfImportResult.imported.dates` / `skipped.dates` 返回计数；审计 `import` 摘要追加日期数。

## 9. 面板与交互

- 档案卡下方新增「这一周」小卡（S5）；
- 新增「她记得的日子」卡：列表 + 内联添加表单 + 启停/编辑/删除（S2）；
- 新增「时间线」折叠区：默认折叠、加载更多（S4）；
- 所有文案走 i18n（`self.dates.*` / `self.review.*` / `self.timeline.*`），中英同步；
- 新增组件独立文件，避免 `self-panel.tsx`、`use-self.ts` 超过 300 行。

## 10. 测试与验收

| 层 | 用例 |
|---|---|
| database | `v063` 建表/默认值/幂等/旧库升级；日期仓储 CRUD 与排序 |
| core | 时间块：第 1 天、跨天、跨年、无其他会话、无档案；日期：2/29、12/31、未来起始年、第 N 个；提醒：当天/提前、同一年去重、优先心愿、占额度；时间线：合并顺序、过滤、分页；回顾：7 天窗口计数 |
| web | 日期 CRUD 200/422/404/limit；时间线分页；`temporal` 字段；导入含/不含 dates、幂等；导出含 dates |
| 面板 | 添加/启停/删除确认；回顾数字渲染；时间线加载更多 |
| eval | `eval:self` 增加日期 fixtures 与 API 用例；`pnpm check` / `pnpm selftest` 全绿 |

验收口径：

- 同一天重复调用主动发起，纪念日只提醒一次；
- 纪念日提醒不消耗心愿日额度：先发纪念日，再发心愿仍可成功（额度未减）；
- 同一天最多 1 条纪念日提醒；两个纪念日同日时只取最近一条；
- 周回顾只在周一出现，每周最多一次；近 7 天无活动时跳过并回落心愿；
- 关闭主动发起后不提醒，但面板仍可管理日期；
- 关闭自我总开关后，时间块、日期提醒、时间线接口均不产生写入与新数据；
- 导出再导入同一份文件，日期全部跳过且本地不被覆盖。
