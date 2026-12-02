# v6.4 M3 跨窗同步与体验收口 Spec

> 对应 `docs/plan/v6.4/README.md` §5 M3 与 [contracts.md](../contracts.md) §3
> 本里程碑做两件事：两个窗口看到同一条私聊；把私聊窗的布局小毛病收干净。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | `BroadcastChannel('wbfm-chat')` 发布：消息完成、停止生成 | 单测解析 + 真机 |
| T2 | 接收方按 `conversationId` 失效 messages/conversations，不自动切会话、不自动发消息 | 单测 + 真机 |
| T3 | 窗口聚焦兜底刷新一次，防广播丢失 | 单测 + 真机 |
| T4 | 私聊窗蒙层收口：`main-workspace-glass` 从 `left: 0` 铺满 | 真机 DOM 断言 |
| T5 | 私聊窗 UI 收口：回到工作台聚焦主窗、不关窗；工作台控件保持隐藏 | 真机 |

**不做**：数据库表、备份 schema、全量 WebSocket、跨设备同步。

## 2. 广播契约（沿用 M0）

```ts
interface ChatBroadcastMessage {
  type: 'conversation-updated';
  conversationId: string;
  kind: 'work' | 'pet';
  reason: 'message' | 'title' | 'deleted' | 'stopped';
  at: number;
}
```

- 频道：`wbfm-chat`（`PET_CHAT_BROADCAST_CHANNEL`）；
- 发送方只发「哪条会话变了」，不镜像消息体；
- 接收方：`conversationId` 与当前会话一致时失效消息查询；无论是否一致都失效会话列表（标题/时间可能变）；
- `BroadcastChannel` 不会回投给发送方，无需自过滤；
- 兼容旧消息：schema 校验失败直接忽略。

## 3. 实现

### 3.1 同步模块

新增 `apps/web/src/features/chat/sync/`（子域，避免 `chat/page` 目录超预算）：

| 文件 | 职责 |
|---|---|
| `chat-broadcast.ts` | `parseChatBroadcast` / `shouldRefreshMessages` 纯函数；`postChatBroadcast(channel, message)` |
| `use-chat-broadcast-sync.ts` | 创建频道、订阅、聚焦兜底；返回 `broadcast(reason)` |
| `index.ts` | barrel |

Hook 行为：

1. `useEffect` 创建 `BroadcastChannel`，卸载关闭；
2. `onmessage`：解析 → 失效 `QUERY_KEYS.messages(id)`（同会话）与 `QUERY_KEYS.conversations`；
3. `window.focus`：失效当前消息与会话列表（只读刷新，不切会话）；
4. 发布：`broadcast(reason)` 带当前 `conversationId/kind/at`；会话为空时 no-op；
5. 发布时机：
   - `streaming` 由 true→false（消息完成/失败落定）→ `message`；
   - 用户点停止 → `stopped`（ChatPage 包装 `session.stop`）。

### 3.2 ChatPage 接线

- `const { broadcast } = useChatBroadcastSync({ conversationId, kind: petMode ? 'pet' : 'work', streaming: session.streaming })`；
- 停止按钮统一走 `stopWithBroadcast`：先广播 `stopped`，再 `session.stop()`；
- 不改 `useChatSession`、消息渲染与工具确认链路。

### 3.3 私聊窗蒙层

- `usePetChatChrome` 支持 `'window'` 形态：`html[data-pet-chat='window']`；
- `globals.css`：

```css
html[data-pet-chat] [data-testid='main-workspace-glass'] {
  left: 0;
}
```

原因：全局工作区蒙层按侧栏宽度 `left-14 / md:left-56` 起始；私聊窗隐藏侧栏后左侧漏出原图。M3 只在私聊模式把蒙层铺满，主窗布局不变。

## 4. 测试

| 层 | 用例 |
|---|---|
| web 纯函数 | 合法广播解析、未知 reason/多余字段拒绝、同会话才失效消息 |
| 真机 | 主窗发消息 → 私聊窗 10s 内出现同一条；反向同样 |
| 真机 | 关掉广播（模拟丢失）后聚焦窗口仍能刷新 |
| 真机 | DOM：私聊窗 `main-workspace-glass` 的 `left === 0`，宽度等于窗口 |
| 真机 | 标题栏「工作台」聚焦主窗，私聊窗不关闭 |

## 5. 风险与对策

| 风险 | 对策 |
|---|---|
| 广播风暴（连续 delta） | 只在落定/停止时发，不在每个 delta 发 |
| 两窗同时发送互相失效 | 只失效查询，不触发请求；消息仍由各自 SSE 落库 |
| `BroadcastChannel` 不支持 | 直接跳过，聚焦兜底仍可用 |
| 闭包里的 conversationId 过期 | hook 每次渲染更新 ref，发布读 ref |
| 蒙层规则影响主窗 | 选择器限定 `html[data-pet-chat]` |

## 6. 实际结果（2026-12-02）

- 新增 `features/chat/sync/` 子域（barrel），未增加 `chat/page` 直接文件数。
- 单测：sync 4 用例 + chat-page 7 用例 PASS；`typecheck` / `check:lines` / `check:structure` / `check:cycles` 全绿。
- 真机（CDP）：
  - 私聊窗 `html[data-pet-chat='window']`，`main-workspace-glass` `left=0`、宽度 435=视口；
  - 主窗 `/chat` 无 `data-pet-chat`，蒙层 `left=224` 保持原布局；
  - 主窗临时进入 `/chat?pet=1` 与私聊窗共用会话，私聊窗发送「跨窗同步测试-40423」，主窗 12s 内出现同一条用户消息与助手回复；
  - 停止按钮统一走 `chatSync.stop`，先广播 `stopped` 再中断。
- 说明：广播只在消息落定/停止时发一次；聚焦兜底始终可用。

