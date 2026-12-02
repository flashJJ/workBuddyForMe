# v6.4 M2 多出口语音仲裁 Spec

> 对应 `docs/plan/v6.4/README.md` §5 M2 与 [contracts.md](../contracts.md) §2
> 本里程碑把 M1 的「私聊窗临时静音」替换为显式 owner 仲裁：任一时刻只有一个窗口出声/占麦。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | 主进程 `VoiceOutletBroker`：default main、claim 抢占、release 回落、epoch 递增、窗口关闭自动释放 | 单测状态机 |
| T2 | `voice:claim` / `voice:release` / `voice:owner` / `voice:state` IPC 与发送方角色解析 | 单测：未知 sender 拒绝、角色不可伪造 |
| T3 | 渲染层 `useVoiceOutlet(role)`：初始对齐、owner 事件订阅、claim 后同步 ref | 单测纯函数 + 真机 |
| T4 | 只有 owner 出声：`voiceBridge.ttsEnabled` 按 ref 读取、`onAudio` 非 owner 丢帧、revoked 立即 `playback.cancel()` | 单测 + 双窗真机 |
| T5 | 发送前 claim：`send/sendTask/retry/retryWithFallback` 先 claim 再请求 | 单测 + 真机 |
| T6 | 中继过滤：`pet:relay` 与 `pet:directive` 从「仅主窗」扩为「当前 owner」；非 owner 丢弃 | 单测 |
| T7 | M1 `suppressVoice` 退场；私聊窗 TTS 按 owner 工作，ASR 仍仅主窗（P1 再放） | typecheck + 真机 |

**不做**：跨窗消息同步（M3）、私聊窗 ASR/麦克风租约（P1）、场戏与字幕（M4）。

## 2. 契约增量（shared）

`packages/shared/src/pet/window/voice-outlet.ts` 追加：

```ts
export const VOICE_STATE_CHANNEL = 'voice:state';

export const voiceOwnerSnapshotSchema = z
  .object({ ownerId: z.enum(VOICE_WINDOW_ROLES), epoch: z.number().int().nonnegative() })
  .strict();
export type VoiceOwnerSnapshot = z.infer<typeof voiceOwnerSnapshotSchema>;

export interface WbfmVoiceBridge {
  claim(request: VoiceClaimRequest): Promise<VoiceClaimResult>;
  release(request: VoiceReleaseRequest): Promise<void>;
  getState(): Promise<VoiceOwnerSnapshot>;
  onOwner(cb: (event: VoiceOwnerEvent) => void): () => void;
}
```

`voice:claim` 仍「活跃操作总是授予」；`voice:release` 仅当前 owner 有效。

## 3. 主进程

### 3.1 Broker

新增 `apps/desktop/src/main/pet/voice-outlet/voice-outlet-broker.ts`：

```ts
class VoiceOutletBroker {
  claim(role: VoiceWindowRole): VoiceClaimResult;
  release(role: VoiceWindowRole): void;
  getState(): VoiceOwnerState;
  handleWindowClosed(role: VoiceWindowRole): void;
  isOwnerSender(sender: unknown): boolean;
}
```

规则：

1. 初始 `ownerId='main'`、`epoch=0`；
2. `claim`：`epoch+1`；旧 owner（不同角色）收 `revoked`，新 owner 收 `granted`；返回 `{granted:true, ownerId, epoch}`；
3. 同角色重复 claim：只递增 epoch 并回 `granted`；
4. `release`：非 owner no-op；owner 释放后回落 `main`，`epoch+1`，释放方收 `released`，主窗收 `granted`；
5. 私聊窗关闭/崩溃：等价 release，回落 main；
6. `isOwnerSender(sender)`：sender 等于当前 owner 角色的 webContents。

### 3.2 IPC

新增 `voice-outlet-ipc.ts`：

| 通道 | 方向 | 规则 |
|---|---|---|
| `voice:claim` | invoke | zod 校验；sender 必须是主窗或私聊窗，否则 `granted:false` |
| `voice:release` | invoke | 同上，非 owner no-op |
| `voice:state` | invoke | 返回当前 `{ownerId, epoch}` |

角色由 `event.sender` 与两个窗口的 webContents 比对得出，渲染层不能自报。

### 3.3 装配与窗口关闭

`pet-chat-window-bootstrap.ts` 同时创建 broker：

```ts
const chatWindow = createAppPetChatWindow({ ..., onClosed: () => broker.handleWindowClosed('pet-chat') });
createAppVoiceOutletBroker({ getMainWindow, getChatWindow: () => chatWindow });
```

- `PetChatWindowManagerDeps.onClosed`：`closed` 事件回调（仅当前窗）；
- `PetManager.setVoiceOwnerGuard(guard)`：`pet:relay` 与 `pet:directive` 使用 `fromVoiceOwner`；
- 未注入 guard 时保持旧行为（仅主窗）。

## 4. 渲染层

### 4.1 `useVoiceOutlet(role)`

新增 `apps/web/src/features/voice/use-voice-outlet.ts`：

```ts
interface VoiceOutletRuntime extends VoiceOutlet {
  /** 同步 owner 快照，供发送前/音频帧闭包读取 */
  isOwnerRef: React.MutableRefObject<boolean>;
}
```

- 初始：有桥时 `role==='main'`；无桥（纯浏览器）视为 owner；
- 挂载后 `getState()` 对齐，订阅 `onOwner`；`ownerId === role` 即 owner；
- `claim` 成功同步写 `isOwnerRef` 与 state；
- 卸载时 best-effort `release`。

### 4.2 语音伴侣改造

`use-chat-voice-companion.tsx`：

- 新参数 `voiceRole: VoiceWindowRole`，内部挂 `useVoiceOutlet`；
- `voiceBridge` 保持稳定引用，`ttsEnabled` 改为 getter：`userTts && !quiet && ownerRef.current`；
- `onAudio`：非 owner 直接丢帧；owner 才入队并中继桌宠；
- `revoked`（`isOwner` 变 false）：`playback.cancel()`；
- `canArm`：仅主窗且 owner（M2 私聊窗不接 ASR）；
- 主动搭话：非 owner 不发起；
- 发送前 claim：包装 `send/sendTask/retry/retryWithFallback`，先 `claim('send')` 再调用原函数（保持返回类型，异步内部执行）；
- 删除 `suppressVoice` 参数与 ChatPage 传参，改为 `voiceRole={petWindowHost ? 'pet-chat' : 'main'}`。

### 4.3 中继过滤

- 主窗与私聊窗都挂 `useChatPetRelay`；
- 主进程 `pet:relay` 只接受当前 owner 的 sender；
- 非 owner 窗口仍在本地渲染消息/字幕状态，但不写桌宠。

## 5. 测试

| 层 | 用例 |
|---|---|
| shared | `voice:state` 快照 schema 校验 |
| broker | 默认 main、claim 抢占、同角色 epoch、release 回落、关窗释放、isOwnerSender |
| ipc | 主/私聊角色解析、未知 sender 拒绝、state 返回 |
| pet-ipc | `fromVoiceOwner` 生效；未注入回落 fromMain |
| web | `resolveVoiceOwner` 纯函数；companion 的 owner 门控（可用导出纯函数断言） |
| 真机 | 私聊窗 claim 后主窗 getState=pet-chat；主窗 claim 后回落 main；关私聊窗 owner 回 main |

## 6. 风险与对策

| 风险 | 对策 |
|---|---|
| claim 后 React 尚未重渲染，发送仍带 tts:false | `ttsEnabled` 用 ref getter，claim 结果先写 ref 再发送 |
| 两窗同时收 SSE 音频 | 非 owner 在 `onAudio` 入口丢帧，不依赖 UI 状态 |
| revoked 后尾音残留 | 立即 `playback.cancel()`，播放器 `cancelAll` |
| 私聊窗关闭后 owner 悬空 | manager `onClosed` → broker 释放并回落 main |
| 非 owner 抢桌宠气泡 | `pet:relay`/`pet:directive` 按 owner 过滤 |
| 浏览器调试无桥 | `useVoiceOutlet` 视为 owner，保持单窗可用 |

## 7. 实际结果（2026-12-02）

- 契约命名：快照类型用 `VoiceOwnerSnapshot` / `voiceOwnerSnapshotSchema`，避免与 M0 的 `VoiceOwnerState` 枚举重名；契约文档已同步 `voice:state`。
- 单测：shared 86 文件 / 615 用例；desktop 42 用例（broker 7、ipc 3、chat-window 7、bootstrap 3、owner guard 1 等）；web 16 用例。
- 门禁：`pnpm typecheck` 18 任务全绿；`check:lines` / `check:structure` / `check:cycles` 通过。
- 真机（dev Electron + CDP）：
  - 初始 `{ownerId:'main',epoch:0}`；私聊窗 claim → `pet-chat/1`，主窗收到 `revoked`；
  - 主窗 claim → `main/2`，私聊窗收到 `revoked`；
  - 私聊窗 owner 时发送消息，`POST /api/chat/stream` 请求体含 `voice:{tts:true}`；
  - 主窗发送前先 claim（epoch 递增）再带 TTS，验证「发送前抢占」链路；
  - 关闭私聊窗后主窗与桌宠仍在，owner 回落 main。
- 范围说明：私聊窗 ASR/麦克风租约仍留 P1，M2 仅 TTS 与中继按 owner 仲裁。

