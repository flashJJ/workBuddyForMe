# v5.19 计划：想起的片段可回到原对话

> 主题：给 v5.18 的检索预览补上「回到原对话」，从片段直接跳到来源会话
> 版本：v5.19.0（无数据库迁移，`LATEST_SCHEMA_VERSION` 保持 65）
> 备份：schema 10 不变

## 1. 要解决的问题

v5.18 让用户能看到她翻到的片段，但看完就停在面板里：

- 想知道上下文，只能自己再去会话列表里找同名会话；
- 片段只显示标题与时间，同名会话多时难以确认是哪一段；
- 「预览」与「回看」之间少了一步，核对体验不完整。

## 2. 方案

### 2.1 复用既有会话深链

聊天页已支持 `/chat?conversation=<id>` 深链（`use-chat-deep-link.ts`），
进入后由页面负责切助手、切会话：

- 片段条目新增「回到这段对话」按钮；
- 点击后 `router.push('/chat?conversation=' + encodeURIComponent(conversationId))`；
- 不新增 API、不改检索结果结构，`conversationId` 已由 v5.18 返回。

### 2.2 交互与可访问性

- 按钮使用 `type="button"`，不触发表单提交；
- 仅在拿到片段后渲染，空态与失败态保持 v5.18 行为；
- `data-testid="self-operator-snippet-open"`，便于 UI 用例定位。

### 2.3 文案

`self.operatorSearch.open` 中英文案：中文「回到这段对话」，英文「Open conversation」。

## 3. 决策

| # | 决策 | 结果 |
|---|---|---|
| D1 | 跳转粒度 | 会话级，不带 `message` 参数（检索结果暂不返回消息 id） |
| D2 | 实现方式 | 复用 `/chat?conversation=` 深链，不新增路由与状态同步 |
| D3 | 按钮位置 | 每条片段底部右侧，避免整行可点造成误触 |
| D4 | 数据改动 | 无，v5.18 的 `conversationId` 已足够 |
| D5 | 迁移 | 无，schema 65 不变 |

## 4. 非目标

- 不做消息级定位（高亮具体那条消息）；
- 不做「在新窗口打开」或复制深链；
- 不改检索排序、预览条数与提示词注入；
- 不改会话页深链解析逻辑。

## 5. 验收

- 检索出片段后可见「回到这段对话」，点击跳到 `/chat?conversation=<id>`；
- 无片段、检索中、失败时不渲染该按钮；
- 新增组件用例通过，`pnpm check`、`pnpm --filter @wbfm/web test` 全绿。

## 6. 实施状态（2026-11-29）

- 片段跳转按钮、中英文案与组件用例（2 个）已完成；组件用例通过 mock hook 造数据，不新增 fetch stub（符合 MSW 收敛门禁）。
- 三个既有自我面板用例补了 `next/navigation` 上下文 mock，避免新入口导致 `useRouter` 抛错。
- 已通过：`pnpm check`、`pnpm --filter @wbfm/web test`（354 个文件全绿）。
- 版本号未改；v5.14–v5.19 代码均未提交、未打 tag。
