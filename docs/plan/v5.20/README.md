# v5.20 计划：片段精确跳到那段话

> 主题：片段跳转从会话级细化到消息级，落到命中消息并高亮
> 版本：v5.20.0（无数据库迁移，`LATEST_SCHEMA_VERSION` 保持 65）
> 备份：schema 10 不变

## 1. 要解决的问题

v5.19 的「回到这段对话」只跳到会话顶部：

- 长会话里仍要自己往下翻，才能找到片段对应的那句话；
- 同名会话或话题密集的会话，落点不明确；
- 聊天页其实已支持 `&message=<id>` 深链高亮，只是检索结果没带消息 id。

## 2. 方案

### 2.1 检索结果补消息 id

`OperatorSnippet` 新增 `messageId`：

- FTS 召回 SQL 增加 `m.id`；
- 2-gram 扫描 SQL 同样增加 `m.id`；
- 打分阶段写入 `messageId: row.id`；
- 每个会话仍只保留得分最高的一条，`messageId` 即该条消息。

提示词注入块（`buildOperatorSearchBlock`）不展示 id，行为不变。

### 2.2 前端精确跳转

- `SelfOperatorSnippet` 类型补 `messageId`；
- 跳转目标改为 `/chat?conversation=<id>&message=<messageId>`；
- 列表 key 改用 `messageId`，避免同会话同分钟片段的 key 冲突；
- 聊天页已有 `deepLinkMessageId` → `highlightMessageId` 链路，落到消息并高亮。

### 2.3 文案

`self.operatorSearch.open` 从「回到这段对话」改为「回到这段话」，
英文从「Open conversation」改为「Open message」。

## 3. 决策

| # | 决策 | 结果 |
|---|---|---|
| D1 | 消息 id 来源 | 检索 SQL 直接返回 `messages.id`，不额外查询 |
| D2 | 去重后 id | 保留该会话最高分消息的 id，与展示片段一致 |
| D3 | 高亮 | 复用聊天页既有 `&message=` 深链，不新增参数 |
| D4 | 提示词 | 不变，id 仅用于前端跳转 |
| D5 | 迁移 | 无，schema 65 不变 |

## 4. 非目标

- 不做片段前后文展开或复制原文；
- 不做消息级「定位失败」的额外兜底 UI（沿用聊天页缺失提示）；
- 不改检索排序、条数与时间窗；
- 不改 `buildOperatorSearchBlock` 的文本格式。

## 5. 验收

- API 返回的每个片段都带 `messageId`；
- 点击「回到这段话」跳到 `/chat?conversation=<id>&message=<id>`；
- 聊天页按深链高亮对应消息（既有能力）；
- 核心与组件用例通过，`pnpm check`、`pnpm --filter @wbfm/web test` 全绿。

## 6. 实施状态（2026-11-29）

- 检索结果 `messageId`、前端精确跳转与中英文案已完成。
- 核心检索、API 路由、片段卡片用例均已补充并通过。
- 已通过：`pnpm check`、`pnpm --filter @wbfm/web test`（354 个测试文件全绿）、`pnpm eval:search`（命中 5/5，p95 5.0ms）。
- 版本号未改；v5.14–v5.20 代码均未提交、未打 tag。
