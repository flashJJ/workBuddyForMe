# Anthropic《The components of agent memory》与 WorkBuddyForMe 记忆系统对比分析

> 分析对象：Anthropic Engineering, *The components of agent memory*（2026-11-06）
> 对照对象：WorkBuddyForMe 5.2.0，记忆相关能力截至 v4.21
> 分析日期：2026-11-26
> 一句话结论：文章把智能体记忆拆成「记忆笔记、显著性判断、dreaming」三层；我们已经做稳了「结构化笔记 + 混合检索 + 可审计治理」，但还没有做出「模型自主选择、转录校验、记忆表征/索引」这三层。

---

## 0. 一页结论

| 问题 | 结论 |
|---|---|
| 我们和文章最大的相同点 | 都认为记忆是跨会话保留、可供后续读取的上下文；都采用「回合后写入 + 检索召回 + 定期维护」的基本闭环 |
| 我们和文章最大的不同 | 文章让模型在文件空间里自主决定记什么、怎么组织；我们让系统用固定 schema、固定决策函数和审计表来保证可控、可解释、可回滚 |
| 我们已经领先的地方 | 版本链与双时态、确定性冲突裁决、作用域隔离、审计与用户治理、本地优先、可选嵌入降级、召回解释、低延迟 |
| 我们最明显的三个缺口 | 1）没有基于原始转录的离线纠错（dreaming）；2）没有记忆索引/仪表盘，模型不知道自己知道什么；3）没有「规则/策略/陷阱」这类高价值记忆类型与证据字段 |
| 最值得补的一件事 | 做「dreaming-lite」：离线、可选、批量地拿记忆对照原始消息，只做纠错和补证据，不自由生成，不碰硬约束 |
| 最不该照搬的一件事 | 让模型自由写文件、自由覆盖。对本地优先、多助手、可备份的产品来说，这会直接破坏审计、隔离与隐私边界 |

---

## 1. 文章拆解

### 1.1 定义边界：什么算 agent memory

文章的定义很窄：**智能体从经验（用户交互、被分配的任务）中获得，并在不同会话之间保留下来、以后可以读取的上下文**。

明确排除三类东西：

1. 模型权重变化（训练期间写入的参数）；
2. 单次会话内的 in-context learning；
3. compaction（用摘要替换早期对话轮次，让模型在新窗口里继续工作）。

这个边界很重要。它把「上下文管理」和「长期记忆」分开了：摘要、压缩、当前窗口里的临时信息，都不等于长期记忆。

### 1.2 三个组件

```mermaid
%%{init: {"themeVariables": {"fontSize": "14px"}, "flowchart": {"wrappingWidth": 600, "htmlLabels": false, "nodeSpacing": 30, "rankSpacing": 30}}}%%
flowchart LR
  A["会话日志 / 工具轨迹<br/>经历与证据"] --> B["记忆笔记<br/>global.md / 主题文件"]
  B --> C["显著性判断<br/>什么值得写"]
  C --> D["dreaming<br/>离线反思"]
  D --> E["纠错<br/>对照原始转录"]
  D --> F["构建表征<br/>wiki / 链接"]
  D --> G["层级晋升<br/>预加载索引"]
  E --> B
  F --> B
  G --> B
```

- **记忆笔记（memory notes）**：把值得留下的事件、事实、规则写成笔记，存进一个跨会话可读的记忆目录。文章把写记忆称为一种「预测」：写下一条规则，就是预测未来还会用到它。
- **显著性判断（salience judgment）**：在还不知道后面会发生什么时，判断什么值得记。文章的核心反例是 Sonnet 3.7 玩《宝可梦红》：每场战斗、每件道具、每个 NPC 都单独建文件，最终 413 个文件、225 个文件夹，只拿到 1 枚徽章；而 Fable 5 只在两个文件夹里写了 9 个文件，外加一个 `global.md`，拿到 4 枚徽章。差别不在「记得多」，而在「只记那些不写就会消失的东西」——策略、计划、验证过的规则，而不是屏幕上每回合都能读到的金钱和坐标。
- **dreaming（离线反思）**：利用空闲时间回看日志和转录，纠正错误、合并重复、构建新的记忆表征（如 wiki），并把真正重要的内容晋升到预加载层。它不是「再写一遍」，而是「拿原始证据校验已有记忆」。

### 1.3 文章给出的证据

| 实验 | 观察 | 对我们的含义 |
|---|---|---|
| CL-Bench 1.0 数据库任务 | 每道题开新会话，只保留记忆目录；模型从「写猜测」逐步进化到「写规则 + 规则依据 + 陷阱警告」 | 记忆的价值不在条目数，而在「可复用的规则 + 证据 + 失败教训」 |
| 《宝可梦红》显著性 | Sonnet 3.7：413 文件 / 225 文件夹 / 1 徽章；Fable 5：9 文件 + `global.md` / 4 徽章 | 记录一切会变成维护负担，挤占真正任务的时间 |
| 显式写入规则 | 「只记录失败」会让 Opus 5、Opus 4.7 的记忆增益明显下降；强模型自由判断显著性效果更好 | 固定规则适合弱模型，不应一刀切限制强模型 |
| 引导读取记忆 | Sonnet 4.6 经常不读记忆；提示「先读记忆再回答、并验证假设」后分数接近翻倍；Sonnet 5 不需要提示，10 次有 9 次会主动读 | 「模型会不会主动用记忆」本身是能力差异；产品层可以用自动召回兜底 |
| dreaming 纠错 | 宝可梦月见山：错误笔记让 Claude 三次掉回原路并放弃；对照转录纠正后直达华蓝市 | 错误记忆不会「放着不动」，它会被后续会话信任并放大 |
| wiki 表征 | 35 万文件 / 约 4.2 亿 token 语料；dreaming 从 2 轮到 128 轮，25 题得分从 13% 到 48%；搜索 + wiki 从 54% 到 61%，单独搜索 53%，单独 wiki 最好 48%；每题约省 2 万 token | 「检索 + 结构化表征」优于单通道；但表征必须抽象，不能画一张和帝国一样大的地图 |
| 目标聚焦 | 并购任务中，初始 wiki 因多个 agent 同时覆盖共享表格，57 条合同事实只写入 41 条（72%）；反思并改为「每份合同一页、单 agent 负责、逐字引用」后达到 100% | dreaming 不只是清理，还可以根据失败反馈调整记忆组织方式 |
| 层级与预加载 | Claude Code 的 `MEMORY.md` 每次只加载前 200 行或 25KB；顶层要小，细节下沉并留链接 | 预加载层是「索引」，不是「全量记忆」 |

### 1.4 文章给 builder 的三条结论

1. **少记，但记只有你能知道的东西**：策略、计划、验证过的规则要记；能从环境里随时读到的状态不要记。
2. **强模型自己判断显著性，弱模型才需要显式引导**：固定写规则可能削弱强模型。
3. **记忆需要维护，不只是存储**：笔记会过期、会写错、会漂移；dreaming 是对应的维护层。

文章也承认开放问题仍在：什么时候写（当场写会抢注意力，dreaming 又会延迟）、如何在不全量检查的情况下保持记忆最新、以及「转录搜索」和「表征」谁做地基。

---

## 2. WorkBuddyForMe 的记忆系统现状

### 2.1 分层：我们实际有五层

| 层 | 载体 | 生命周期 | 作用 |
|---|---|---|---|
| 短期对话 | `messages` + 递归摘要 | 会话内 / 压缩后保留摘要 | 当前对话连续性 |
| 结构化事实 | `conversation_facts` | 会话内，随摘要更新 | 数字、日期、决策、未决问题 |
| 工作记忆 | `task_checkpoints` + work-plan | TTL，完成/超时归档 | 目标、计划、待办、最近工具结果、下一步 |
| 长期记忆 | `memories` + `memory_events` + `memories_fts` + `memories_vec` + `memory_edges` | 跨会话，active / archived / superseded | 事实、偏好、事件、共同经历、硬约束 |
| 任务沉淀 | `memories` 中 `subjectKey=agent-task:<runId>` 的 event | 跨会话，可衰减 | 任务结论、证据、未竟项 |

和文章的定义相比，我们的「记忆」边界更宽：既包含跨会话长期记忆，也把会话摘要、任务结论、工作记忆检查点纳入了同一个记忆叙事。好处是产品上只有一个「记忆」概念；风险是**把上下文管理产物（摘要）也当成长期记忆写入了库**。

### 2.2 数据模型：一行记忆不是一个字符串

一条长期记忆至少包含：

- 分类：`fact / preference / event / relationship / constraint`；
- 内容、重要度、置信度；
- 作用域：`global / assistant / conversation`；
- 主体键 `subjectKey`（如 `allergy:peanut`、`residence:city`）；
- 版本链：`version / supersededBy / validFrom / validTo`；
- 生命周期：`status / ttlAt / lastConfirmedAt / recallCount / lastAccessedAt`；
- 来源：`source`（manual / extract / realtime / summary / legacy）+ 来源会话/消息；
- 审计：`memory_events` 记录 create / merge / update / supersede / archive / restore / delete 的前后快照与 actor；
- 派生索引：FTS5 全文、可选 sqlite-vec 向量、关系边 `memory_edges`。

这比文章里的「文件夹 + Markdown」严格得多。代价是表达力弱：我们没有一个可以自由组织层次、写长文、放链接的地方；收益是每一条都能被治理、被评测、被回滚。

### 2.3 写入：四条入口，系统主导

| 入口 | 触发 | 是否调模型 | 写入内容 | 关键代码 |
|---|---|---|---|---|
| 实时硬约束 | done 帧之前，同步 | 否，纯规则 | 过敏、忌口、带时间前缀的禁止、显式「记住」；`pinned=1`、`importance>=0.95` | [memory-constraint.ts](../../packages/core/src/memory/lifecycle/memory-constraint.ts) |
| 回合后抽取 | done 之后，fire-and-forget | 是，temperature 0 | 五类记忆，最多 5 条，模型给 importance / subjectKey | [extractor.ts](../../packages/core/src/memory/extractor.ts)、[post-turn-jobs.ts](../../packages/core/src/chat/turns/post-turn-jobs.ts) |
| 显式记忆意图 | 用户说「记住 / 忘掉」 | 否（记住走 embedding，忘掉走召回） | 记住写助手作用域 fact；忘掉只归档，最多 3 条，最低分 0.55 | [intent-memory.ts](../../packages/core/src/memory/intent-memory.ts) |
| 摘要 / 任务沉淀 | 压缩产出摘要、任务终态 | 否 | 摘要写成 event（importance 0.6）；任务写「目标 + 结论 + 证据 + 未竟项」 | [post-turn-jobs.ts](../../packages/core/src/chat/turns/post-turn-jobs.ts)、[task-memory.ts](../../packages/core/src/work-plan/task-memory.ts) |

写入决策是纯函数，不调用 LLM：

```text
同 subjectKey 且内容相同        → merge（刷新确认时间）
同 subjectKey 且内容不同        → supersede（旧行保留，version+1）
向量最近邻距离 ≤ 0.35           → merge（视为重复）
其余                            → create
```

这条设计直接对应文章的「记忆是预测」：我们让模型给出 importance 和 subjectKey，但**不让模型参与冲突裁决**，从而保证可复现、可测试、可审计。

### 2.4 召回：自动、混合、可解释

```mermaid
%%{init: {"themeVariables": {"fontSize": "14px"}, "flowchart": {"wrappingWidth": 600, "htmlLabels": false, "nodeSpacing": 30, "rankSpacing": 30}}}%%
flowchart TD
  Q["用户消息 / 任务目标"] --> V["向量通道<br/>top 20（可选）"]
  Q --> K["FTS 关键词通道<br/>top 20"]
  V --> F["融合打分<br/>0.55 / 0.20 / 0.15 / 0.10"]
  K --> F
  F --> S["作用域 / TTL / 状态过滤"]
  S --> N["一跳邻居扩展<br/>种子 2 条，邻居最多 2 条"]
  N --> C["同主体冲突裁决<br/>固定 > 新鲜 > 置信度 > 稳定顺序"]
  C --> B["场景预算<br/>chat 3 条 / 600 token"]
  B --> P["system 注入"]
```

- 候选池：向量与 FTS 各 20 条；无嵌入模型时语义权重并入关键词（0.75 / 0.15 / 0.10），不会整体失效；
- 融合：语义 0.55、关键词 0.20、重要度 0.15、新鲜度 0.10；新鲜度按类别半衰期衰减（事实/偏好 180 天、事件 60 天、共同经历 365 天、约束不衰减）；
- 置顶：`pinned` / `constraint` 分数下限 0.9，每轮最多 3 条，不参与衰减；
- 冲突：同一 `subjectKey` 只注入 1 条，落选值保留在库中；
- 预算：`chat` / `task` 3 条 × 600 token，`intent-forget` 5 条 × 750 token；置顶不计 token；
- 解释：最近 5 次召回只保留元数据（场景、耗时、候选/入选数、按分数/预算/冲突丢弃数、各通道命中数、裁决理由），不落库、不含 query 原文和记忆正文。

### 2.5 注入：固定顺序 + 10% 配额

系统提示词的固定顺序是：

```text
表情指令 → 身份卡/人设 → 全局追加 → 意图倾向 → 共同经历
→ 情绪 → 硬约束 → 结构化事实 → 摘要 → 长期记忆 → 技能 → RAG
```

记忆块受两层上限约束：

1. 全局配额：记忆占上下文约 10%；
2. 块内上限：`MEMORY_BLOCK_RESERVE_TOKENS = 512`，超出硬截断。

这跟文章的「顶层要小」是一致的。不同的是：文章的顶层是**一个由 dreaming 维护的索引**，我们的顶层是**每轮按 query 现取的 3 条**，外加最多 3 条置顶/硬约束。我们没有「模型知道自己知道什么」的目录。

### 2.6 维护：有节奏，但主要是清理

| 任务 | 频率 | 做什么 | 是否调模型 |
|---|---|---|---|
| 衰减归档 | 回合成功后，至少间隔 7 天 | `importance × recency × usage` 分档归档；30 天内不动；只归档不删除；置顶/约束豁免 | 否 |
| TTL 归档 | 每次衰减任务 | `ttl_at` 到期即归档 | 否 |
| 空闲整理 | 启动后一次 + 每 24h | 同义 subjectKey 归一、完全重复内容归档、悬空关系边清理；只归档不删除 | 否 |
| 审计轮转 | 启动后一次 + 每 24h | 超过保留期（默认 90 天）的事件按 action/actor 聚合后删除原文 | 否 |
| 关系边 | 写入时 | 同一条助手消息写入的多条记忆之间建 `same_source` 边，权重 0.8 | 否 |

这是一套「零模型成本」的维护体系。它解决的是「记忆膨胀、重复、悬空、审计无限增长」，但没有解决文章最关心的「记忆写错了怎么办、记忆能不能被重新组织成更好的表征」。

### 2.7 治理、观测与评测

- 治理：固定 / 取消固定 / 升降权 / 合并 / 归档 / 恢复 / 删除 / 按状态清空 / 导出；全部写 `actor='user'` 审计；硬约束拒绝取消固定。
- 观测：总量、活跃、归档、被取代比例、零召回率、召回总轮次、用户纠正次数、置顶数、降权数、合并数、关系边数、最近整理摘要。
- 评测：
  - 本地快速基线：16 条 golden 用例，hit@3 = 0.875，零召回率 = 0，平均召回 0.53ms（关键词通道），关系邻居 4/4；
  - 端到端回答评测：`eval-memory.mjs`，起服务、调模型、可选 LLM judge；
  - 另有冲突、陈旧、负样本、作用域隔离四类单测/集成用例。

---

## 3. 逐维对比

| 维度 | Anthropic 文章 | WorkBuddyForMe | 判断 | 说明 |
|---|---|---|---|---|
| 记忆定义 | 窄：跨会话保留的知识；排除权重、in-context、compaction | 宽：长期记忆 + 摘要记忆 + 任务记忆 + 工作记忆 | 部分对齐 | 我们把 compaction 摘要写成了 event 记忆，边界比文章宽 |
| 记忆单元 | 文件/笔记，可自由组织（`global.md`、主题文件夹） | 数据库行，固定字段；另有事实表、检查点表 | 形态不同 | 我们强在治理，弱在表达力；没有「策略/规则」类型 |
| 写入主体 | 模型在会话中或 dreaming 中自主写 | 系统规则 + 回合后 LLM 抽取 + 用户显式意图 | 差距 | 模型不能在任务中主动记一条「这个坑别再踩」 |
| 显著性 | 强模型自由判断；弱模型给引导；记「不写就消失」的东西 | 固定五类 + 最多 5 条 + 规则硬约束 + 寒暄跳过 | 部分对齐 | 我们避免了 413 个文件的灾难，但也缺少策略/陷阱类记忆 |
| 冲突与版本 | 文章强调错误记忆会被信任；dreaming 对照转录纠错 | subjectKey + 向量去重 + create/merge/supersede + 双时态 + 审计 | 我们的优势 | 确定性、可回滚；但没有转录级校验 |
| 维护/巩固 | dreaming：纠错、合并、建表征、晋升、目标聚焦 | 24h 零模型整理：主体归一、重复归档、悬空边清理；衰减/TTL/审计轮转 | 部分对齐 | 我们是 housekeeping，不是 reflection |
| 表征 | wiki + 链接；搜索 + wiki 优于单通道 | FTS + 向量 + 同源边一跳邻居 | 差距 | 邻居边只是共现关系，不是语义地图 |
| 层级/预加载 | 分层记忆；顶层小索引；Claude Code 只加载 `MEMORY.md` 前 200 行/25KB | 置顶/硬约束最多 3 条预加载；其余按 query 取 top 3 | 部分对齐 | 我们有「小顶层」，但没有「索引/仪表盘」 |
| 召回 | 模型用搜索工具按需读文件；强模型会主动读 | 自动混合召回，弱模型也不会漏读 | 我们的优势 | 我们消除了「模型不读记忆」的失败模式 |
| 治理/审计 | 文章未展开 | 版本链、审计、治理动作、导出、保留期 | 我们的优势 | 本地产品的信任基础 |
| 评测 | 长周期任务、CL-Bench、宝可梦、Harvey LAB | 召回 hit@3、零召回、冲突/陈旧/负样本/隔离；另有端到端 judge | 差距 | 我们测「找得到」，文章测「用得久、学得会」 |
| 隐私/成本 | Managed Agents、记忆目录、dreaming 模型成本 | 本地 SQLite、嵌入可选、零模型约束/整理、可备份 | 我们的优势 | 我们更适合离线、隐私敏感、成本敏感场景 |

### 3.1 关键发现一：我们是「记忆数据库」，文章是「记忆工作区」

我们的记忆是 schema 化的：每条都有分类、重要度、作用域、版本、有效期、审计。它适合被管理、被评测、被回滚，但不适合承载「一大段策略」「一张路线图」「一个项目的来龙去脉」。

文章的记忆是文件化的：模型可以写 `global.md` 当仪表盘，可以按地点、按玩法建文件夹，可以在 wiki 里互链。它更接近人做笔记的方式，表达力强，但天然难审计、难隔离、难保证不漂移。

这两条路不是谁替代谁。对我们来说，**不该放弃 schema 去换自由文件**；更合理的做法是在 schema 之上补一个「受控的自由文本层」，例如新增 `rule` / `strategy` 类型，或增加一个由系统维护的「记忆仪表盘」块。

### 3.2 关键发现二：我们的「选」偏保守，「修」偏机械

文章最值钱的两段，一段讲「选」：只记不写就会消失的东西；一段讲「修」：拿原始转录校验笔记。

我们的「选」是固定五类 + 最多 5 条 + 重要度打分。它不算激进，但有两个盲区：

1. **没有「规则/策略/陷阱」类型**。任务里学到的「部署前先跑迁移」「这个 API 分页参数是 cursor 不是 page」最接近 `event` 或 `fact`，但没有证据字段、没有验证状态，也没有「这是一条规则」的语义。文章里 CL-Bench 的 Opus 5 之所以闭环，靠的正是「规则 + 怎么知道它为真 + 陷阱警告」。
2. **摘要记忆可能污染长期记忆**。`runPostTurnJobs` 会把压缩摘要写成 `kind=event`、`source=summary`、`importance=0.6` 的记忆。文章明确把 compaction 排除在 agent memory 之外；我们却把它写进了长期记忆。摘要本身是模型生成的二手信息，容易丢数字、丢限定条件，长期召回会带来「听起来对、细节不对」的风险。

我们的「修」是 24h 零模型整理：归一 subjectKey、归档完全重复、清理悬空边。这能解决「重复」，但解决不了「错误」：一条写错但没有重复、没有同主体冲突的记忆，会一直 active，直到衰减或用户手动纠正。文章用月见山的例子说明，这种错误不会被放着不动，它会被下一次会话信任。

### 3.3 关键发现三：我们有检索通道，没有记忆地图

文章的 wiki 实验说明：搜索 + 表征 > 单独搜索 > 单独表征。我们的召回是「query → 20+20 候选 → 融合 → top 3」，邻居边只在同源记忆之间扩一跳，最多 2 条。它能解决「这条记忆和那条记忆是一起写的」，但解决不了：

- 这个助手到底知道哪些主题？
- 哪些主题是完整的，哪些只有零散几条？
- 用户问一个模糊问题时，应该先看哪个主题？
- 一条新记忆应该挂到哪个已有主题下？

这就是「模型不知道自己知道什么」。文章用 `global.md` 和 wiki 链接解决；我们的 `task_checkpoints` 只解决当前任务的工作记忆，不解决长期知识索引。

### 3.4 关键发现四：我们自动召回，反而避开了文章的「弱模型不读记忆」问题

文章提到 Sonnet 4.6 经常不读记忆文件，提示后分数接近翻倍；Sonnet 5 才会 10 次有 9 次主动读。我们的做法是**每轮在回答前自动召回**，不依赖模型主动性。这对本地产品很重要：用户可能接的是小模型、旧模型、甚至没有工具调用能力的模型。自动召回把「读不读」从模型能力问题变成了系统保证。

这是我们的结构性优势，应该保留。文章的建议「告诉模型记忆是干什么的，但不要规定怎么用」更适合有强工具调用能力的云端模型；我们的用户模型谱系更杂，固定管线 + 自动召回更稳。

### 3.5 关键发现五：我们的评测是「检索层」，文章是「任务层」

我们有两套评测：

- `memory-report.mjs`：16 条 golden，内存 SQLite，复用召回管线，测 hit@3、零召回率、耗时、邻居命中；当前基线 hit@3 0.875、零召回 0、平均 0.53ms（关键词通道）。
- `eval-memory.mjs`：起服务、真实对话、可选 LLM judge，测回答是否命中要点。

这两套都比文章的实验便宜、可重复，但它们回答的是「记忆有没有被找出来」「回答有没有提到」，不是「记忆有没有让一个跨会话任务越做越好」。文章测的是后者：同一个任务、每次新会话、只靠记忆目录，模型能不能逐步写出更好的规则。我们的评测还没有这种「学习闭环」场景。

### 3.6 关键发现六：隐私、成本、可移植性，是我们的差异化

文章的记忆目录在 Managed Agents 里，dreaming 要跑模型、要读大量转录、要建 wiki。这套东西能力强，但对本地桌面产品有三个现实问题：

1. **成本**：每个会话都反思、每次整理都调模型，对本地小模型不现实；
2. **隐私**：转录里可能有用户的私密内容，离线反思必须本地做，且要能关；
3. **可移植**：文件式记忆和产品数据模型分离，备份/迁移/多助手隔离都要额外设计。

我们的 SQLite + 审计 + 作用域 + 可选嵌入，天然适合「本地优先」。所以正确的策略不是照搬 dreaming，而是做「本地可承受的 dreaming-lite」。

---

## 4. 差距与优先级

| 优先级 | 差距 | 价值 | 成本 | 建议 |
|---|---|---|---|---|
| P0 | 没有基于原始转录的记忆纠错 | 高：直接减少「错误记忆被反复信任」 | 中：复用消息表、审计、supersede 管线 | 做 dreaming-lite，离线、可选、批量、只纠错 |
| P0 | 没有记忆索引/仪表盘 | 高：让模型知道自己知道什么，减少零召回和重复问 | 低-中：先用确定性规则生成 200-400 token 索引 | 每助手一个「记忆目录」块，预加载 |
| P1 | 没有规则/策略/陷阱类型 | 高：文章证明这是长期任务最值钱的记忆 | 中：新增 kind + 证据/验证字段 + 迁移 | 新增 `rule` 类型，任务记忆可升级为规则 |
| P1 | 评测停在检索层 | 中-高：无法判断记忆是否让任务越做越好 | 中：扩展 golden 为多会话脚本 | 增加「冷启动 vs 有记忆」对照评测 |
| P2 | 模型不能在任务中主动记笔记 | 中：错过现场发现的坑 | 中-高：新工具 + 权限 + 审计 | 受限 `memory.note` / `memory.correct` 工具 |
| P2 | 关系边只有同源共现 | 中：缺少主题级表征 | 中：整理任务生成主题 hub | 先做 hub，不贸然做全量 wiki |
| P2 | 重要度没有结果反馈 | 中：importance 只是预测，没有被验证 | 中：用户纠正检测 + 置信度回写 | 先做规则版「用户说不对」检测 |

---

## 5. 建议落地

### 5.1 P0：dreaming-lite（转录校验，不是自由生成）

目标：用原始消息校验记忆，纠正错误、补证据；不新增无来源记忆，不改硬约束，不删除。

建议流程：

```text
触发：启动后空闲 / 每 24h / 用户手动
范围：最近 N 天创建或更新的 active 记忆（可配置上限）
输入：记忆行 + 其 sourceMessageId 对应的用户/助手消息（不足时跳过）
模型：严格 JSON，最多 3 条建议，temperature 0
输出：
  - confirm：记忆正确，刷新 lastConfirmedAt
  - correct：给出 correctedContent + evidenceMessageId + confidence
  - merge：给出 targetMemoryId
  - flag：无法判断，标记 needsReview
落库：复用 persister.persist / repo.supersede，actor='dream'，写审计
保护：constraint 不参与；无 sourceMessageId 不处理；单次 token/时间上限；失败静默
```

关键点：

- **必须对照原始转录**，否则只是让模型再猜一次；
- **只允许纠错和补证据**，不允许「自由联想」生成新记忆；
- **审计 actor 区分 dream**，用户可以看到「这条是做梦改的」，并一键回滚；
- **默认关闭或低频率**，让用户为本地模型成本做选择；
- 指标：纠错条数、用户回滚率、纠错后召回命中率、stale 记忆占比。

### 5.2 P0：记忆索引 / 仪表盘

目标：用很小的 token 代价，让模型知道「这个助手记得什么」。

建议先做确定性版本，不调模型：

- 数据：active 记忆按 `subjectKey` 分组；无 subjectKey 的按 kind 分组；
- 选择：每组取 importance 最高、lastConfirmedAt 最新的 1 条；总数控制在 8-12 条；
- 渲染：`【记忆目录】` + 每组一行「主题：一句摘要」；总长 200-400 token；
- 注入：放在硬约束之后、结构化事实之前；不替代按 query 召回的 3 条；
- 预算：使用现有 memory 配额，不额外挤占；
- 设置：可开关、可限制条数；
- 后续：等 dreaming 稳定后，再让 dreaming 维护这个目录的摘要与链接。

这相当于我们自己的 `global.md`，但由系统生成、可审计、不会漂移。

### 5.3 P1：新增 `rule` / `strategy` 记忆类型

文章里最强的记忆不是「用户住杭州」，而是「3 次抛球失败就改变节奏」「部署前先跑迁移」这种规则。我们目前只能把它塞进 `event` 或 `fact`，丢失语义。

建议：

- `MEMORY_KINDS` 增加 `rule`（或 `strategy`）；
- 字段增加 `evidence`（来源消息/文档）、`verifiedAt`、`verifiedBy`、`verificationStatus`（unverified / confirmed / refuted）；
- 抽取提示词增加「规则/陷阱/可复用步骤」类别；
- 任务记忆在终态时，除了写 event，还可以产出一条候选 rule（需证据）；
- UI 增加「规则」筛选与「已验证/未验证」徽标；
- 评测增加「规则复用」用例。

### 5.4 P1：把评测从「检索层」推进到「任务层」

在现有 `memory-golden.json` 之外，增加多会话脚本：

```text
阶段 1：新会话，给助手一组资料/任务，让它犯错并写记忆
阶段 2：新会话，冷启动，只靠记忆回答同类问题
对照：无记忆基线 vs 有记忆
指标：任务成功率、规则复用率、重复错误率、token 成本
```

不需要一上来就做 128 轮；先做 2-5 轮的小闭环，能验证「记忆有没有让下一次更好」即可。

### 5.5 P2：受限的 agent memory tool

如果希望模型在任务中记笔记，建议做受限工具，而不是开放文件系统：

- 名称：`memory.note` / `memory.correct`；
- 作用域：只允许当前助手；
- 配额：每次任务最多 3 条；
- 禁止：写 constraint、改 pinned、删除、跨助手；
- 审计：`actor='agent'`，记录 runId；
- 权限：沿用工具权限门控，默认关闭；
- UI：任务结束后可在记忆面板看到「本次任务新增」。

### 5.6 明确不要照搬的部分

1. **不要让模型自由写文件、自由覆盖**：会绕过审计、作用域、备份和隐私边界；
2. **不要每轮都 dreaming**：成本高、延迟大，本地产品应批量、空闲、可选；
3. **不要把 wiki 全量注入**：文章自己提醒「和帝国一样大的地图不是表征」；
4. **不要让模型改硬约束**：健康、禁忌类约束必须由用户确认；
5. **不要把摘要当事实**：摘要可以进上下文，但不应该默认进长期记忆；如果保留，至少要标注来源与不确定性。

---

## 6. 结论

文章的核心不是「记忆要更大」，而是「记忆要更小、更准、更会自我维护」。它把记忆分成笔记、显著性判断、dreaming 三层，并用 CL-Bench、宝可梦、Harvey LAB 证明了：**少量经过验证的规则，比大量未经整理的记录更有用；原始转录是纠错的唯一可靠地基；表征必须抽象，预加载层必须小。**

我们的系统在另一个方向上做得很扎实：版本链、双时态、确定性冲突、作用域、审计、治理、本地降级、召回解释。这些是文章没有展开、但对本地产品更关键的能力。我们不需要把数据库换成文件夹，也不需要让模型自由发挥。

更合适的路线是：

1. 保留「结构化 + 可审计」的地基；
2. 补上「转录校验」的维护层（dreaming-lite）；
3. 补上「记忆目录」的预加载层；
4. 补上「规则/策略 + 证据」的记忆类型；
5. 把评测从「找得到」推进到「越用越准」。

一句话：**文章教我们怎么让记忆更像人，我们的系统保证记忆更像一个可以托付的产品。下一步是把两者接起来，而不是二选一。**

---

## 附录 A：代码索引

| 能力 | 文件 |
|---|---|
| 记忆服务入口 | [memory-service.ts](../../packages/core/src/memory/memory-service.ts) |
| 回合胶水 / 注入格式 | [turn-memory.ts](../../packages/core/src/memory/turn-memory.ts) |
| 回合后任务 | [post-turn-jobs.ts](../../packages/core/src/chat/turns/post-turn-jobs.ts) |
| 写入决策 | [memory-write.ts](../../packages/core/src/memory/lifecycle/memory-write.ts) |
| 写库编排 | [memory-persist.ts](../../packages/core/src/memory/lifecycle/memory-persist.ts) |
| 召回编排 | [memory-recall.ts](../../packages/core/src/memory/lifecycle/memory-recall.ts) |
| 打分 / 冲突 / 预算 | [memory-retriever.ts](../../packages/core/src/memory/lifecycle/memory-retriever.ts) |
| 衰减 / TTL | [memory-decay.ts](../../packages/core/src/memory/memory-decay.ts) |
| 空闲整理 | [memory-consolidate.ts](../../packages/core/src/memory/graph/memory-consolidate.ts) |
| 关系边 | [memory-edges.ts](../../packages/core/src/memory/graph/memory-edges.ts) |
| 实时硬约束 | [memory-constraint.ts](../../packages/core/src/memory/lifecycle/memory-constraint.ts) |
| 显式记住/忘掉 | [intent-memory.ts](../../packages/core/src/memory/intent-memory.ts) |
| 任务沉淀 | [task-memory.ts](../../packages/core/src/work-plan/task-memory.ts) |
| 系统提示注入顺序 | [prompt.ts](../../packages/core/src/chat/context/prompt.ts) |
| 上下文配额 | [context-plan.ts](../../packages/core/src/chat/context/context-plan.ts) |
| 调度（整理 / 轮转） | [server-scheduler.ts](../../apps/web/src/lib/server/server-scheduler.ts) |
| 本地检索基线 | [memory-report.mjs](../../scripts/eval/memory-report.mjs) |
| 端到端记忆评测 | [eval-memory.mjs](../../scripts/eval/eval-memory.mjs) |
| 当前基线报告 | [memory-report.json](../eval/memory-report.json) |

## 附录 B：文章数字与我们的基线

| 指标 | 文章 | 我们 |
|---|---|---|
| 记忆组织 | 文件夹 + `global.md` + wiki 链接 | SQLite 行 + FTS + 可选向量 + 同源边 |
| 单次写入量 | 模型自定 | 每回合最多 5 条候选 |
| 召回条数 | 模型按需搜索 | 每回合 3 条 × 600 token（chat） |
| 召回通道 | 搜索 / wiki | 向量 + FTS + 置顶 + 邻居 |
| 维护 | dreaming，多轮模型反思 | 24h 零模型整理 + 7 天衰减 + 90 天审计轮转 |
| 长任务评测 | CL-Bench / 宝可梦 / Harvey LAB | 16 条检索 golden + 端到端 judge |
| 当前命中 | 文章未给统一 hit@3 | hit@3 0.875，零召回率 0，平均 0.53ms（关键词通道） |
| 成本特征 | 模型调用多，能力上限高 | 零模型路径多，本地可承受 |

> 注：两边的任务、数据、指标不同，数字不能直接比较。这里放在一起，只是为了说明「我们强在什么、弱在什么」。

---

## 参考

- Anthropic Engineering, *The components of agent memory*（2026-11-06）：https://www.anthropic.com/research/components-of-agent-memory
- 中文翻译：https://blog.csdn.net/qq_45257495/article/details/170564724
- 英文解读：https://dev.to/tng_thnhnhn_c933ee88b/anthropics-agent-memory-explained-notes-salience-judgments-and-dreaming-3hm7
- Claude Code memory 文档：https://code.claude.com/docs/en/memory
- Claude memory tool 文档：https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool
