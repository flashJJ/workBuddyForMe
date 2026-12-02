# v6.4 契约冻结（M0）

> 状态：📝 草案（待 M0 实现时随代码冻结）
> 本文件只冻结跨进程/跨窗口边界；UI 细节与内部实现不在此列。

## 1. 私聊窗 query 契约

页面：`/chat?pet=1&host=pet-window`

| 参数 | 取值 | 语义 |
|---|---|---|
| `pet` | `1` | 进入私聊模式（v6.3 已有） |
| `host` | `pet-window` / 缺省 | 布局提示：隐藏工作台专属控件，按独立窗尺寸排版；缺省保持 v6.3 主窗紧凑模式 |

约束：

- `host` 只是布局提示，不承担权限/身份；桌面端窗口身份由主进程 `BrowserWindow` 实例决定；
- 裸浏览器打开 `host=pet-window` 时按普通页面渲染，不显示窗口控制按钮（无 preload 桥）；
- 未知 `host` 值按缺省处理；
- 私聊会话仍由 `POST /api/conversations {kind:'pet'}` 幂等创建，不因窗口不同而分会话。

## 2. 语音出口仲裁（VoiceOutletBroker）

### 2.1 角色与通道

| 通道 | 方向 | 载荷 |
|---|---|---|
| `voice:claim` | renderer → main | `{ requestId: string; reason: 'send' \| 'asr' }` |
| `voice:release` | renderer → main | `{ requestId: string }` |
| `voice:owner` | main → all renderers | `{ ownerId: WindowRole; epoch: number; state: 'granted' \| 'revoked' \| 'released' }` |
| `voice:state` | renderer → main（M2） | 返回 `{ ownerId: WindowRole; epoch: number }`，不改变 owner |

```ts
type WindowRole = 'main' | 'pet-chat';
```

- 主进程按 `event.sender.id` 映射窗口角色，渲染层不能自报 `ownerId`；
- 未注册窗口的 claim 直接拒绝（`granted:false`）；
- `voice:claim` 的响应：`{ granted: boolean; ownerId: WindowRole; epoch: number }`。

### 2.2 状态机

```mermaid
stateDiagram-v2
  [*] --> MainOwner
  MainOwner --> PetChatOwner: pet-chat claim
  PetChatOwner --> MainOwner: main claim
  PetChatOwner --> PetChatOwner: pet-chat claim (same epoch+1)
  MainOwner --> MainOwner: main claim (same epoch+1)
  PetChatOwner --> MainOwner: pet-chat release / close / crash
```

规则：

1. 默认 owner 为主窗；
2. 任意窗口**显式发送消息或启动语音输入**时 claim，claim 总是授予（活跃操作优先），旧 owner 立即收到 `revoked`；
3. 旧 owner 收到 `revoked` 后 ≤300ms 内：取消播放、停止 ASR、释放麦克风、丢弃后续音频帧；
4. 同一窗口重复 claim 递增 `epoch`，旧代际的迟到帧不得播放；
5. `release` 只有当前 owner 有效；非 owner 调用为 no-op；
6. 窗口关闭/崩溃/导航销毁自动 release，owner 回落到主窗；
7. 仅 owner 窗口允许：
   - 以 `voice:{tts:true}` 发起朗读（非 owner 发送时先 claim，claim 成功后再发起）；
   - 调用 `pet:relay-performance` 写桌宠字幕/电平/状态。

### 2.3 渲染层约定

新增 `useVoiceOutlet(role)`：

```ts
interface VoiceOutlet {
  isOwner: boolean;
  epoch: number;
  claim(reason: 'send' | 'asr'): Promise<boolean>;
  release(): Promise<void>;
}
```

`window.wbfm.voice` 另含 `getState(): Promise<{ ownerId; epoch }>`，用于窗口挂载时对齐；该调用不抢占 owner。

- `useVoicePlayback`/`AudioPlaybackQueue` 在非 owner 时丢弃带 `audio` 的帧；
- 非 owner 仍可接收文本 delta 并落库，不因静音丢消息；
- 收到 `revoked` 时调用 `playback.cancel()` 并清空字幕缓冲。

## 3. 跨窗会话同步（BroadcastChannel）

频道：`wbfm-chat`

```ts
interface ChatBroadcastMessage {
  type: 'conversation-updated';
  conversationId: string;
  kind: 'work' | 'pet';
  reason: 'message' | 'title' | 'deleted' | 'stopped';
  at: number;
}
```

规则：

- 发送方：消息完成、标题变更、会话删除、停止生成后广播；
- 接收方：若 `conversationId` 等于当前会话，失效 messages/conversations 查询并重取；
- 接收方不得因广播自动发送消息或自动切换会话；
- 窗口 `focus` 时兜底重取一次当前会话，防止广播丢失；
- 不做全量状态镜像，不做 WebSocket。

## 4. 场戏执行契约

### 4.1 输入

v6.4 只执行能力清单中的场戏：

```ts
{ kind: 'scene', sceneId: string }
```

- `sceneId` 必须存在于 `PetCapabilityManifest.scenes`；
- 内联 `beats` 仍符合 schema，但 v6.4 执行器返回 `unsupported_avatar`，`detail` 为 `inline-scene-unsupported`；
- 未知名返回 `unknown_capability` + `missing:[{kind:'scene', id}]`。

### 4.2 cue 映射

| cue | 执行 | 说明 |
|---|---|---|
| `line` | `say` | 通过 line pool + i18n 解析为文本；无法解析则跳过并记录 |
| `motion` / `pose` / `expression` | 对应单步指令 | 沿用现有执行器 |
| `prop` | 对应 prop 指令 | 只执行 `attach/detach/place/show/hide/use` |
| `camera` / `lighting` | 对应舞台指令 | preset 必须在清单内 |
| `move` | `move` | 目标为场景声明位置 |
| `sequence` | 展开为子步骤 | 递归上限 2 层 |
| `look` / `gesture` / `behavior` / `sound` / `branch` | 跳过 | 记录 `skippedKinds`，不阻断整场 |

### 4.3 多席过滤

- 只执行 `actor` 缺省或等于当前桌宠 actor 的 cue；
- 其他 actor 的 cue 跳过并记录 `skippedActors`；
- 若过滤后没有任何可执行 cue，返回 `unsupported_avatar`，`detail` 说明原因。

### 4.4 时长与回执

- 场戏时长按最后一个 beat 的 `at` + 估算时长计算；超过 30s 返回 `budget_exceeded`，不截断执行；
- 回执沿用 `PetPerformanceReceipt`，新增可选字段：

```ts
skipped?: {
  kinds: string[];
  actors: string[];
};
```

- `skipped` 只用于诊断，不影响 `completed` 状态；工具层可把它转成一行摘要给模型。

## 5. 窗口状态

文件：`<userData>/pet-chat-window.json`

```ts
interface PetChatWindowState {
  version: 1;
  bounds: { x: number; y: number; width: number; height: number };
  maximized: boolean;
}
```

规则：

- 打开前按当前显示器工作区夹取；越界回收到工作区；
- 尺寸下限 360×480，上限不超过工作区；
- 文件损坏/版本不符时回落到默认位置（桌宠右侧），不阻断开窗；
- 不写入数据库、不进备份。

## 6. 入口与回退

| 入口 | 行为 |
|---|---|
| 双击桌宠 | `PetChatWindowManager.open()`；成功则不导航主窗 |
| 右键「聊两句」 | 同上，并预填 promptKey（沿用 v4.15） |
| 命令面板「和她说」 | 同上 |
| 创建失败/无 Electron 桥 | `focusMain('/chat?pet=1')`，保持 v6.3 行为 |
| 私聊窗关闭 | 只关窗；桌宠与主窗不动 |
| 主窗关闭 | 级联关闭私聊窗；应用退出语义不变 |

## 7. 兼容性

- 旧 `/chat?pet=1` 主窗模式保留，作为回退与浏览器调试路径；
- `kind`、备份 schema、数据库版本不变；
- 老桌宠窗不认识的新 IPC 通道不影响现有表演指令；
- 外部 MCP 工具面不变，`scene` 执行只扩展可执行范围。
