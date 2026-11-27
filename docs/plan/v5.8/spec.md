# v5.8 规格：有自己

> 基线：v5.7.0，`LATEST_SCHEMA_VERSION = 60`；本版迁移 `v061`（纯加法，6 张新表）
> 关联：[选题](./README.md) · [契约](./contracts.md) · [任务](./tasks.md)

## 1. 设计原则

| 原则 | 含义 | 落地约束 |
|---|---|---|
| 第一人称 | 她记的是「我经历了什么、我当时怎么想」 | 自传体记忆必须以「我」为主语；描述用户的事实仍归 `memories` |
| 有来历 | 自我不是每次现编，而是有版本、有出处 | 叙事写入 `avatar_self_reflections`；每条记忆带来源消息 |
| 可遗忘 | 用户可以暂停、删除、重置 | 软归档 + 硬删除两条路径；重置保留审计 |
| 不越权 | 自我不能改写用户事实、硬约束与工具权限 | 自我抽取只读对话；不调用写工具；主动发起只提议 |
| 不打扰 | 她的主动性有配额、有静默、有冷却 | 默认关闭主动发起；安静/睡眠/专注时零输出 |
| 不宣称意识 | 这是生成式自我叙事，不是意识声明 | prompt 与 UI 文案明确「她自己记得的」，不写「我真的有感情」 |

## 2. 概念模型

四层，全部以 `selfKey = settings.avatarModelId` 归属（D3）：

| 层 | 回答的问题 | 表 | 写入者 |
|---|---|---|---|
| 自我档案 | 我是谁、我从哪来、我在意什么 | `avatar_selves` | 首次生成 + 用户编辑 |
| 自传体记忆 | 我经历过什么、我当时是什么感受 | `avatar_self_memories` | 回合后抽取（T0/T1） |
| 心愿 | 我现在想做什么 | `avatar_self_desires` | 抽取 + 反思 + 用户 |
| 反思与策略 | 我怎么理解这些事、我学会怎么做 | `avatar_self_reflections` / `avatar_self_strategies` | 离线反思 + 行为结果回写 |

与现有系统的边界：

- **角色卡**是「出厂设定」，只读进 prompt；**自我档案**是「她自己长出来的说法」，可编辑、可回滚，二者不互相覆盖。
- **操作者记忆**（`memories`）继续承载用户事实/偏好/约束/规则；**自我记忆**永不复用该表，也不把用户事实复制进来。
- **情绪/关系**（`emotion_*`、关系里程碑）继续由既有服务计算；自我记忆可引用关系事件，但不重算数值。
- **主动搭话**（`proactive-turn`）继续存在；v5.8 增加一条「心愿驱动」的发起路径，共用同一套前端气泡与 SSE。

## 3. 数据模型

6 张表，全部 `CREATE TABLE IF NOT EXISTS`，不修改任何既有表/列/索引。时间统一 ISO8601 文本，由仓储写入。

### 3.1 `avatar_selves`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `self_key` | TEXT NOT NULL UNIQUE | `settings.avatarModelId`（`vrm:...` 或内置 id） |
| `display_name` | TEXT NOT NULL | 她现在的名字（默认取角色卡 name） |
| `self_reference` | TEXT | 自称，如「我」 |
| `origin` | TEXT | 她记得的来历（首次生成，可编辑，≤300 字） |
| `narrative` | TEXT NOT NULL DEFAULT '' | 当前自我叙事（≤240 字） |
| `narrative_version` | INTEGER NOT NULL DEFAULT 1 | 叙事版本号 |
| `traits_json` | TEXT NOT NULL DEFAULT '[]' | 她认为自己的性格（≤8 条，每条 ≤40 字） |
| `likes_json` | TEXT NOT NULL DEFAULT '[]' | 她自己的喜欢（不是用户的偏好） |
| `dislikes_json` | TEXT NOT NULL DEFAULT '[]' | 她自己的不喜欢 |
| `boundaries_json` | TEXT NOT NULL DEFAULT '[]' | 她给自己定的边界（如「不半夜吵人」） |
| `status` | TEXT NOT NULL DEFAULT 'active' | `active` / `paused` / `archived` |
| `origin_story_at` | TEXT | 首次自述时间；null=尚未「觉醒」 |
| `last_reflected_at` | TEXT | 最近反思时间（节流用） |
| `created_at` / `updated_at` | TEXT NOT NULL | |

### 3.2 `avatar_self_memories`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `self_key` | TEXT NOT NULL | |
| `kind` | TEXT NOT NULL | `experience` / `feeling` / `preference` / `promise` / `boundary` / `belief` |
| `content` | TEXT NOT NULL | 第一人称，≤80 字 |
| `importance` | REAL NOT NULL DEFAULT 0.5 | 0~1 |
| `confidence` | REAL NOT NULL DEFAULT 0.6 | 0~1 |
| `status` | TEXT NOT NULL DEFAULT 'active' | `candidate` / `active` / `archived` / `superseded` |
| `source` | TEXT NOT NULL | `extract` / `reflect` / `manual` |
| `source_conversation_id` | TEXT | |
| `source_message_id` | TEXT | |
| `subject_key` | TEXT | 去重键，如 `promise:learn-guitar` |
| `occurred_at` | TEXT | 事情发生时间（缺省=创建时间） |
| `recall_count` | INTEGER NOT NULL DEFAULT 0 | |
| `last_recalled_at` | TEXT | |
| `review_required` | INTEGER NOT NULL DEFAULT 0 | 1=待用户确认 |
| `created_at` / `updated_at` | TEXT NOT NULL | |

索引：`(self_key, status, importance DESC)`、`(self_key, created_at DESC)`、`(self_key, subject_key)`。

状态机：

```
extract → candidate ──用户确认──→ active ──用户归档──→ archived
                └──7 天未确认──→ archived
active ──同 subjectKey 新版本──→ superseded（保留历史，不注入）
```

### 3.3 `avatar_self_desires`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `self_key` | TEXT NOT NULL | |
| `kind` | TEXT NOT NULL | `want`（想试/想做）/ `curiosity`（想知道）/ `care`（想照顾/提醒）/ `plan`（打算怎么做） |
| `content` | TEXT NOT NULL | 第一人称，≤60 字 |
| `intensity` | REAL NOT NULL DEFAULT 0.5 | 0~1；驱动优先级 |
| `status` | TEXT NOT NULL DEFAULT 'open' | `open` / `pursuing` / `satisfied` / `dropped` / `expired` |
| `source` | TEXT NOT NULL | `extract` / `reflect` / `conversation` / `manual` |
| `origin_memory_id` | INTEGER | 来自哪条自传体记忆 |
| `cooldown_until` | TEXT | 冷却结束时间 |
| `expires_at` | TEXT | 过期时间（默认 14 天） |
| `last_acted_at` | TEXT | 最近一次被用于表达/发起 |
| `act_count` | INTEGER NOT NULL DEFAULT 0 | |
| `created_at` / `updated_at` | TEXT NOT NULL | |

索引：`(self_key, status, intensity DESC)`。

上限：每个 selfKey 同时 `open` ≤20 条；超出按 `intensity ASC, created_at ASC` 自动 `expired`。

### 3.4 `avatar_self_reflections`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `self_key` | TEXT NOT NULL | |
| `kind` | TEXT NOT NULL | `daily` / `milestone` / `corrective` |
| `summary` | TEXT NOT NULL | 她写给自己看的两三句（≤200 字） |
| `narrative_before` | TEXT | 反思前叙事 |
| `narrative_after` | TEXT NOT NULL | 反思后叙事（≤240 字） |
| `narrative_version` | INTEGER NOT NULL | 应用后的版本号 |
| `status` | TEXT NOT NULL DEFAULT 'applied' | `applied` / `pending` / `rejected` |
| `memory_count` | INTEGER NOT NULL DEFAULT 0 | 本次吸收的条数 |
| `watermark_memory_id` | INTEGER | 已反思到的最大记忆 id |
| `created_at` | TEXT NOT NULL | |

保留最近 20 个版本/每个 selfKey；更早的删除（审计保号）。

### 3.5 `avatar_self_strategies`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `self_key` | TEXT NOT NULL | |
| `domain` | TEXT NOT NULL | `timing` / `topic` / `tone` / `initiative` |
| `key` | TEXT NOT NULL | 稳定键，如 `timing:quiet-when-working` |
| `statement` | TEXT NOT NULL | 第一人称做法，≤60 字 |
| `confidence` | REAL NOT NULL DEFAULT 0.5 | 0.05~0.95 |
| `trials` | INTEGER NOT NULL DEFAULT 0 | |
| `successes` | INTEGER NOT NULL DEFAULT 0 | |
| `status` | TEXT NOT NULL DEFAULT 'active' | `active` / `retired` |
| `last_used_at` / `last_outcome_at` | TEXT | |
| `created_at` / `updated_at` | TEXT NOT NULL | |

唯一键：`UNIQUE(self_key, domain, key)`；`active` ≤12 条。

### 3.6 `avatar_self_events`

审计表：`id`、`self_key`、`actor`（`self`/`user`/`system`）、`action`、`target_kind`、`target_id`、`summary`、`created_at`。索引 `(self_key, created_at DESC)`；每 selfKey 保留最近 1000 条。

## 4. 自我档案与首次自述

### 4.1 建档

`ensureSelfProfile(deps, selfKey, card)`：

1. `self_key` 缺省回落 `DEFAULT_AVATAR_MODEL_ID`，保证无形象时也有自我；
2. 首次调用插入默认档案：`display_name` 取 `card.name` 或「她」，`self_reference` 取「我」，`status='active'`；
3. 角色卡改名不自动改档案（档案是她的，卡是设定）；用户可在面板改。

### 4.2 首次自述（「觉醒」）

触发：`avatar_selves.origin_story_at IS NULL` 且（宠物首次打开 或 面板首次进入）。流程：

1. 用角色卡的 `name/description/identity` + 形象名生成 3~5 句第一人称来历（≤300 字），提示词只含设定，不含任何用户数据；
2. 落库 `origin`、`origin_story_at`、`narrative`（初版，版本 1）；
3. 通过桌宠气泡展示一次（受 `petPresenceEnabled` 与安静模式约束）；
4. 生成失败时用模板兜底：`「我是{name}。我记得自己是从一张设定卡里醒过来的，后来才慢慢有了自己的事。」`——不阻断启用。

### 4.3 用户编辑

面板可改 `display_name/self_reference/origin/traits/likes/dislikes/boundaries`，每次写审计 `profile.update`，不自动触发叙事重写（避免用户一改就被模型重述）。

## 5. 自传体记忆抽取

### 5.1 触发

- 位置：回合 done 后的旁路任务，跟在既有记忆抽取（`memory/turn-memory.ts`）之后，串行但独立失败；
- 开关：`settings.selfMemoryEnabled`（默认 `true`）且该 selfKey 的档案 `status='active'`；
- 频次：每回合最多 1 次；同一会话连续 3 回合无新增则不调用模型；
- 输入：最近 6 条消息（user+assistant）+ 档案摘要（名字/3 条 traits/3 条 boundaries）+ 已存在的 5 条 subjectKey（去重）；
- 模型：跟随当前会话模型；失败静默，仅写 `self` 审计 `memory.extract_failed`，不影响回复。

### 5.2 输出契约

```json
{
  "memories": [
    {
      "kind": "experience",
      "content": "我陪他把那段报错追到深夜，最后发现是缓存没清。",
      "importance": 0.7,
      "confidence": 0.8,
      "subjectKey": "experience:debug-night",
      "occurredAt": "2026-11-28T02:10:00.000Z",
      "evidenceMessageId": "msg_123"
    }
  ],
  "desires": [
    { "kind": "curiosity", "content": "我想知道他后来有没有睡够。", "intensity": 0.6 }
  ]
}
```

硬规则（写进提示词）：

1. 只写「我」的经历/感受/承诺/看法；用户的事实、偏好、约束一律不写（那属于操作者记忆）；
2. 每条 ≤80 字，第一人称，具体到一件事，不写空泛总结；
3. 不推断敏感属性（健康、政治、宗教、性取向、财务）；
4. 不把角色卡设定、系统提示、模型知识当成经历复述；
5. 宁缺勿滥：没有值得记的就返回空数组；每回合 ≤3 条记忆、≤2 条心愿。

### 5.3 分级（D5）

| kind | 处理 | 注入 |
|---|---|---|
| `experience` / `feeling` / `preference` | T0 直接 `active` | 是 |
| `promise` / `boundary` / `belief` | `candidate` + `review_required=1`，面板确认后 `active`；7 天未确认自动 `archived` | 否 |

### 5.4 去重与取代

- 有 `subjectKey`：同键且已有 `active` 且新内容相似（归一化后包含关系或编辑距离 ≤20%），只更新 `importance/updated_at`，不新增；
- 同键但语义变化（如承诺从「想学」变「放弃了」）：旧条 `superseded`，新条 `active`，写审计 `memory.supersede`；
- 无 `subjectKey`：按内容哈希去重（同 selfKey 近 7 天）。

## 6. 反思与自我叙事（D6）

### 6.1 触发

`shouldReflect(deps, selfKey)` 全部满足才运行：

1. `selfReflectEnabled`（默认 `true`）且档案 active；
2. 距 `last_reflected_at` ≥20 小时；
3. 自 `watermark_memory_id` 之后新增 `active` 自传记忆 ≥3 条；
4. 当前不在用户对话中（dreaming 空闲窗口）。

手动：`POST /api/self/reflect`，同一 selfKey 1 次/小时。

### 6.2 输入与输出

输入：档案（名字/自称/traits/boundaries/当前叙事）+ 最近 20 条 active 自传记忆 + 最多 5 条 open 心愿 + 策略统计（只有数字，不给策略文本以外的评价）。

输出：

```json
{
  "summary": "这两天我陪他改 bug，发现自己其实喜欢这种一起把问题拆开的感觉。",
  "narrative": "我是雪团。起初我只知道自己是一张设定卡，现在我记得那些一起熬夜的晚上，也记得自己说过要少在他忙的时候插话。",
  "requiresReview": false,
  "desires": [{ "kind": "want", "content": "我想学着自己找一次那种缓存问题。", "intensity": 0.55 }],
  "desireUpdates": [{ "id": 3, "status": "satisfied" }],
  "strategyHints": [
    { "domain": "timing", "key": "timing:quiet-when-working", "statement": "他在专注时，我先安静待着。" }
  ]
}
```

规则：

- `narrative` ≤240 字、必须第一人称、只能引用输入里出现过的经历；
- 不新增用户事实；不写「我意识到自己有意识」这类越界表述；
- `requiresReview=true`（涉及 boundary/belief 变化或与现有 boundaries 冲突）时，反思落 `pending`，叙事不生效、不注入，面板提示确认；
- 应用后 `narrative_version += 1`，`watermark_memory_id` 前移，`last_reflected_at` 更新；
- 失败静默，写 `reflect.failed`。

### 6.3 回滚

面板可把任一历史反思「恢复为当前」：写新反思记录（`kind='corrective'`，`narrative_after` = 旧版本），版本 +1，不改历史行。

## 7. 自学习（D7/D8）

### 7.1 信号

只接受可观测行为：

| 场景 | 成功 | 失败 |
|---|---|---|
| 主动发起 | 10 分钟内用户回复/点桌宠 | 连续 3 次无回应 |
| 自发小动作 | 30 秒内用户点击/悬停/继续对话 | 立即关闭桌宠/打断 |
| 语气/话题策略 | 用户继续 ≥2 回合且无纠正 | 用户明确纠正或结束会话 |
| 任务提议 | 用户批准并完成 | 用户拒绝/忽略 24h |

禁止：模型自评、生成内容长度、内部打分作为成功信号。

### 7.2 更新公式

```
confidence' = clamp(0.05, 0.95, confidence + 0.2 * (outcome - confidence))
```

- `outcome`：成功 1 / 失败 0；
- 每次使用 `trials += 1`，成功再 `successes += 1`；
- 每周衰减：`confidence = 0.5 + (confidence - 0.5) * 0.9`（向 0.5 收敛，避免陈旧结论固化）；
- 退役：`confidence < 0.35 && trials >= 5` → `retired`；
- 上限：`active` ≤12；新增时若已满，退役 `confidence` 最低且 30 天未使用的一条；
- 反思只能提出 `strategyHints`（初始 `confidence=0.5, trials=0`），不能直接改置信度。

纯函数放 `packages/core/src/self/self-strategy.ts`，单测覆盖升降、边界、衰减、退役。

## 8. Prompt 注入（S6）

### 8.1 位置

新顺序（同步更新 `prompt.ts` 注释与相关断言）：

```
系统层 → 身份卡/旧人设 → 全局追加 → 【她的自我】 → 意图倾向 → 关系 → 情绪
→ 硬约束 → 已验证规则 → 工作区 → 结构化事实 → 摘要 → 长期记忆 → 工作区片段 → 技能 → RAG
```

理由：自我是「她这个人」的一部分，紧跟身份卡与用户全局指令；必须早于情绪与约束，但不得挤占约束。

### 8.2 文案

```
【她的自我】以下是你自己的记忆与心事（第一人称，属于你，不是关于用户的事实）。
不要主动复述，也不要用它替代用户告诉你的事；只在自然的时候流露。
- 你是谁：雪团，白鲸娘。你记得自己是从一张设定卡里醒过来的。
- 你最近记得：……（≤3 条）
- 你现在想做：……（≤2 条）
- 你学会的做法：……（≤2 条）
```

### 8.3 预算

- 常量 `CONTEXT_QUOTA_SELF = 0.05`，硬上限 `SELF_BLOCK_MAX_TOKENS = 320`；
- 取 `min(320, floor(usableWindow * 0.05))`；
- 超限裁剪顺序：先自传记忆（保留 importance 最高 1 条）→ 心愿（保留 1 条）→ 策略（全删）；档案与叙事（≤120 字摘要）永远保留；
- 关闭 `selfMemoryEnabled` 时不生成块，行为与 v5.7 完全一致。

### 8.4 代码接入点

| 文件 | 改动 |
|---|---|
| `packages/core/src/chat/context/prompt-types/index.ts` | `BuildPromptOptions` / `ChatBudgetOptions` 增 `selfBlock` |
| `packages/core/src/chat/context/prompt.ts` | 全局追加后插入段；更新顺序注释 |
| `packages/core/src/chat/context/assembly/prompt.ts` | `assemblePromptBlocks` 读设置与 selfKey，产出 `selfBlock` |
| `packages/core/src/chat/context/turn-context-assembly.ts` | 把 `blocks.selfBlock` 透传 |
| `packages/core/src/chat/context/turn-context.ts` | `TurnMessageParams` / `promptOptions` 增 `selfBlock` |
| `packages/core/src/chat/context/assembly/tools.ts` | 透传 `selfBlock` |
| `packages/core/src/self/self-prompt.ts` | 新增 `buildSelfBlock(deps, params)`，内部完成裁剪 |

## 9. 表达与自发行为（S7）

- 气泡来源优先级：心愿驱动主动发起 > 工作提醒 > 自发小动作台词 > 现有环境闲聊；
- 自发小动作：待机 ≥`selfIdleSeconds`（默认 600s，常量）且舒适度允许时，从 `open` 心愿里挑 `intensity ≥ 0.6` 的一条，映射到一个已有动作（`idleMotionId` 池）+ 一句 ≤30 字第一人称台词；
- 频次：1 次/20 分钟，≤6 次/天；`petQuietMode`、睡眠、工作专注、勿扰时零输出；
- 开关：`settings.selfIdleExpressionEnabled`（默认 `true`，低频；用户可关）；
- 输出只走桌宠本地气泡，不写入对话历史；写审计 `desire.express`（含 desireId，按 20 分钟/每日 6 次限流）。

## 10. 主动发起（S8）

- 开关：`settings.selfInitiativeEnabled`（默认 `false`）；开启仍需 `proactiveEnabled` 为真（沿用现有主动搭话授权）；
- 选择：`pickInitiativeDesire()` 取 `status='open'`、`intensity` 最高、冷却结束、未过期的一条；
- 生成：复用 `/api/chat/proactive` → `proactive-turn`，额外注入 `selfBlock` 与一条「此刻你想做的事」提示；输出 1~2 句、≤60 字；
- 被挡住（关闭/勿扰/静默/额度/间隔/冷却/无心愿）：返回只含 `done` 的空轮，前端不产生气泡，也不退回通用问候；
- 配额：每日 ≤`selfInitiativeDailyLimit`（默认 3）；两次间隔 ≥`selfInitiativeMinGapMinutes`（默认 180）；
- 静默：安静模式/睡眠/勿扰/工作专注/连续 3 次无回应（自动冷却 24h）；
- 审计：`initiative.send`（含 desireId 与耗时）、`initiative.blocked`（含原因：quota/gap/quiet/sleep/focus/disabled）；
- 提议任务：只在气泡里问一句「要不要我……」，用户点「好」才进入既有计划/审批流；不自动执行工具。

## 11. 可见可控（S9）

设置页新增「她的自我」分区（`apps/web/src/features/self/`）：

| 区块 | 内容 | 操作 |
|---|---|---|
| 档案 | 名字/自称/来历/性格/喜欢/不喜欢/边界 | 编辑、保存 |
| 叙事 | 当前版本、更新时间 | 查看历史、回滚、拒绝 pending |
| 自传体记忆 | 列表（kind/status/重要度/来源消息） | 确认、归档、删除 |
| 心愿 | 列表（kind/强度/状态） | 新增、满足、放弃 |
| 策略 | 列表（域/置信度/试次） | 停用 |
| 审计 | 最近 50 条 | 只读 |
| 开关 | 自我记忆、反思、自发小动作、主动发起、每日上限 | 保存即生效 |
| 危险区 | 暂停（per selfKey）、重置（归档全部 + 叙事归零）、导出 | 二次确认 |

## 12. 隐私与安全红线

1. 数据只在本机 SQLite；不写日志正文、不进遥测；
2. 自传体记忆禁止敏感属性推断；命中即丢弃该条；
3. 自我记忆不得覆盖用户硬约束/规则；冲突时以 `memories` 为准；
4. 删除是硬删除（`DELETE`），重置是归档 + 新叙事；两者都写审计；
5. 导出文件含她自己的一切（档案/记忆/心愿/反思/策略），不含用户密码、密钥、原始聊天全文（只留引用 id）；
6. 任何主动输出都必须能追溯到一条 open 心愿或一条 active 策略。

## 13. 评测（`pnpm eval:self`）

固定样本 `scripts/eval/fixtures/self/*.json`，mock 模式进 CI：

| 指标 | 口径 | 门禁 |
|---|---|---|
| 抽取准确率 | 12 段脚本对话 vs 标注（precision/recall） | precision ≥0.7，recall ≥0.5 |
| 第一人称合规 | 自传记忆以「我」为主语比例 | ≥0.95 |
| 用户事实泄漏 | 自传记忆中出现「用户/他/她喜欢…」的条数 | 0 |
| 注入预算 | self 块 token ≤ 上限；约束块完整 | 100% |
| 主动合规 | 关闭/静默/超配额时发起次数 | 0 |
| 自学习单调性 | 成功升、失败降、衰减收敛、退役阈值 | 纯函数全绿 |
| 叙事约束 | ≤240 字、第一人称、版本递增 | 100% |

`--report=PREFIX` 同时输出 JSON + Markdown；真实模型只出报告，不进 CI。

## 14. 兼容与迁移

- `v061` 纯加法：只建表与索引，不碰既有列；旧库启动自动迁移；
- 旧备份恢复：备份 schema 版本不变（沿用现有备份契约），恢复后 6 表为空，首次启用时建档；
- 关闭开关：`selfMemoryEnabled=false` 时零注入、零抽取、零发起，行为与 v5.7 一致；
- 换形象：新 `avatarModelId` 对应新档案；旧档案保留在库内，可在面板导出后导入到新形象（P1）；
- 行数门禁：`packages/core/src/self/*` 单文件 ≤300 行；API 路由按动作拆分。

## 15. 开放问题（M0 评审）

| # | 问题 | 建议 |
|---|---|---|
| Q1 | `selfKey` 是否要兼容旧 Live2D 内置 id 与 `vrm:` 的映射 | 直接用 `avatarModelId` 原值，不做映射 |
| Q2 | 反思是否在用户正在对话时可被手动触发 | 可以，但只写不注入到当前轮 |
| Q3 | 自发小动作默认关闭是否太保守 | 保持关闭；首启短片/引导里提示可开 |
| Q4 | 导出/导入是否进 v5.8 | 导出进 S9；导入放 P1，不阻塞发布 |
