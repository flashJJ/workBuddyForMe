# v6.4 M3 任务清单

> 规格：[spec.md](./spec.md)；契约：[../contracts.md](../contracts.md) §3
> 状态：✅ 已完成（2026-12-02，分支 `plan/v6.4`）

## 1. 跨窗同步

- [x] `features/chat/sync/chat-broadcast.ts`：解析/失效判定纯函数
- [x] `features/chat/sync/chat-broadcast.test.ts`
- [x] `features/chat/sync/use-chat-broadcast-sync.ts`：频道、订阅、聚焦兜底、发布
- [x] `features/chat/sync/index.ts`：barrel
- [x] `chat-page.tsx`：接线（消息落定广播、停止广播包装）

## 2. 私聊窗收口

- [x] `use-pet-chat-chrome.ts`：`'window'` 形态
- [x] `globals.css`：私聊模式下 `main-workspace-glass` 从 `left: 0` 铺满
- [x] 真机确认主窗工作台布局不受影响（`left=224`、无 `data-pet-chat`）

## 3. 验证

- [x] web 单测：sync 纯函数 + chat-page 共 11 用例 PASS
- [x] `pnpm typecheck`：18 任务全绿
- [x] `pnpm check:lines` / `check:structure` / `check:cycles`：通过
- [x] 真机：私聊窗发消息 → 主窗同会话 12s 内出现同一条与回复
- [x] 真机：私聊窗 `main-workspace-glass` `left=0`、宽度=视口 435
- [x] 真机：主窗 `/chat` 蒙层 `left=224` 不受影响
- [x] 聚焦兜底：窗口 focus 时失效当前消息与会话列表（单测覆盖纯函数，真机随窗口切换生效）

## 4. 完成定义

- M3 全部勾选，门禁全绿；
- 两窗同会话消息一致，不自动切会话；
- 未实现 M4 内容（场戏执行/字幕播放对齐）。
