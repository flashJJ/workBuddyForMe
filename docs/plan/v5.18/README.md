# v5.18 计划：她想起的片段可查看

> 主题：把 v5.12–v5.14 的跨会话检索开放为只读预览，让用户能核对「她翻到了什么」
> 版本：v5.18.0（无数据库迁移，`LATEST_SCHEMA_VERSION` 保持 65）
> 备份：schema 10 不变

## 1. 要解决的问题

跨会话片段检索（`searchOperatorSnippets`）此前只用于提示词注入：

- 用户看不到她这一轮到底翻到了哪些旧对话，只能从回复里猜；
- 检索没命中时也无法区分「没有相关记录」与「检索被开关关掉」；
- 出问题时缺少可复现的入口，排查只能靠读日志。

## 2. 方案

### 2.1 只读 API

新增 `POST /api/self/operator/search`：

- body：`{ query: string }`，`trim` 后 1–200 字，`strict()`；
- 复用 `searchOperatorSnippets(services, { query })`，与提示词注入同一套检索；
- 返回 `{ snippets: [{ assistantName, conversationId, title, at, content }] }`；
- 不传 `conversationId`，不写入对话、不改变任何状态；
- 被 `selfMemoryEnabled` 关闭时沿用核心逻辑返回空数组。

### 2.2 自我面板入口

`self-panel` 在「她了解到的近况」之后渲染 `SelfOperatorSearchCard`：

- 一个输入框 + 「翻一翻」按钮；
- 空结果、失败、检索中分别有独立文案；
- 结果列表展示助手名、会话标题、时间与命中片段；
- `data-testid`：卡片、输入框、提交按钮，便于后续 UI 测试。

### 2.3 文案

`self.operatorSearch.*` 中英文案：标题、说明、占位、动作、检索中、空、失败。

## 3. 决策

| # | 决策 | 结果 |
|---|---|---|
| D1 | 入口位置 | 自我面板「她了解到的近况」下方，保持同一语义分区 |
| D2 | 是否写库 | 不写；纯查询，不产生对话消息或审计事件 |
| D3 | 是否暴露当前会话排除 | 面板不传 `conversationId`，预览范围是全部旧会话 |
| D4 | 检索实现 | 直接复用 `searchOperatorSnippets`，不复制 FTS/2-gram 逻辑 |
| D5 | 迁移 | 无，schema 65 不变 |

## 4. 非目标

- 不做点击片段跳转到原会话（后续可做）；
- 不做分页、排序切换或时间范围筛选；
- 不做向量检索或同义词扩展；
- 不改提示词注入的内容与预算。

## 5. 验收

- 面板输入关键词后能看到命中片段（助手名、标题、时间、原文）；
- 无命中返回空数组并显示空态，不报错；
- 关闭「自我记忆」后检索返回空；
- 新增 API 路由用例通过，`pnpm check`、`pnpm --filter @wbfm/web test` 全绿。

## 6. 实施状态（2026-11-29）

- API、hook、卡片、面板接线、中英文案与路由用例（3 个）已完成。
- 顺带修复 `live2d-microdynamics.test.ts` 的偶发失败：超时回正用例固定随机数，避免 0.08% 概率触发「偷看」把眼球带偏。
- 已通过：`pnpm check`、`pnpm --filter @wbfm/web test`（353 个文件、1694 个用例全绿）。
- 版本号未改；v5.14–v5.18 代码均未提交、未打 tag。
- v5.21 集成排查补记：补上 `disabled` 字段区分「开关关闭」与「没翻到」，并给 2 字查询加提示；详见 [v5.21](../v5.21/README.md)。
