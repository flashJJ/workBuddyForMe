# v6.5 M0 契约冻结 Spec

> 对应 `docs/plan/v6.5/README.md` §5 M0 与 [contracts.md](../contracts.md)
> 本里程碑只冻结契约与纯函数，不实现窗口行为、IPC 注册或 UI。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | 窗口状态 v2：schema、bounds 校验、v1 → v2 迁移 | zod 校验 + 单测 |
| T2 | 窗口状态 IPC：`get-state / set-pinned / set-muted / reset-position` 通道、载荷 schema、桥类型 | 常量/schema 单测 + typecheck |
| T3 | 静音门控纯函数：`quiet > muted > unfocused`，输出 `ttsAllowed / proactiveAllowed` | 单测逐组合 |
| T4 | ASR 租约语义：复用 `voice:claim(reason:'asr')`，claim/revoked/release 时序写进契约 | 文档评审 + 既有 voice 单测不回归 |
| T5 | barrel 导出与渲染层类型声明 | `@wbfm/shared/pet` 可导入；web typecheck |
| T6 | 门禁：shared 单测、typecheck、行数/结构/循环 | 全绿 |

**不做**：不注册新 IPC、不改 preload 运行时、不创建/移动窗口、不改聊天页与语音 hook、不加 UI。

## 2. 契约要点

### 2.1 窗口状态 v2

`packages/shared/src/pet/window/chat-window-state.ts`：

```ts
const PET_CHAT_WINDOW_STATE_VERSION = 2;

petChatWindowStateSchema = {
  version: 2,
  bounds: { x: int, y: int, width: int > 0, height: int > 0 },
  pinned: boolean,
  muted: boolean,
  openOnLaunch: boolean,
} // .strict()

parsePetChatWindowState(raw): PetChatWindowState | null
```

- v2 解析失败再按 v1 `{ version: 1, bounds, maximized }` 解析，补 `pinned/muted/openOnLaunch=false`；
- 都不合法返回 `null`；`maximized` 丢弃；
- 只做纯解析，不读写文件。

### 2.2 窗口状态 IPC

`packages/shared/src/pet/window/chat-window-ipc.ts` 追加：

```ts
PET_CHAT_GET_STATE_CHANNEL     = 'pet-chat:get-state'
PET_CHAT_SET_PINNED_CHANNEL    = 'pet-chat:set-pinned'
PET_CHAT_SET_MUTED_CHANNEL     = 'pet-chat:set-muted'
PET_CHAT_RESET_POSITION_CHANNEL = 'pet-chat:reset-position'

petChatSetPinnedRequestSchema = { pinned: boolean } // .strict()
petChatSetMutedRequestSchema  = { muted: boolean }  // .strict()
```

桥类型新增可选方法（旧桌面端缺失时按能力降级）：

```ts
interface WbfmPetChatWindowBridge {
  // v6.4 既有 open/close/minimize/focusMain 不变
  getState?(): Promise<PetChatWindowState>;
  setPinned?(pinned: boolean): Promise<PetChatWindowState>;
  setMuted?(muted: boolean): Promise<PetChatWindowState>;
  resetPosition?(): Promise<PetChatWindowState>;
}
```

约束：四个通道只接受当前私聊窗 sender；载荷 `.strict()`；返回写入后的完整状态。

### 2.3 静音门控

`packages/shared/src/pet/window/voice-priority.ts`：

```ts
type PetVoiceSuppressReason = 'quiet' | 'muted' | 'unfocused';

resolvePetChatVoiceGate({ quiet, muted, unfocused }): {
  ttsAllowed: boolean;
  proactiveAllowed: boolean;
  suppressedBy: PetVoiceSuppressReason | null;
}
```

| 输入 | ttsAllowed | proactiveAllowed | suppressedBy |
|---|---|---|---|
| quiet | false | false | quiet |
| muted | false | false | muted |
| 仅 unfocused | true | false | unfocused |
| 无 | true | true | null |

### 2.4 ASR 租约

不新增通道，复用 `voice:claim` 的 `reason:'asr'`。契约冻结以下时序：

1. 武装前 claim；`granted=false` 不武装；
2. 只有 owner 持有 VAD；收到 `revoked` 停采、丢弃在途识别、清空缓冲、电平归零；
3. 解除/关闭 best-effort release；非 owner release 为 no-op；
4. 重新获得 owner 后由 VAD effect 重建完成重校准；
5. 识别文本发送到当前窗口会话。

## 3. 文件改动

| 文件 | 改动 |
|---|---|
| `packages/shared/src/pet/window/chat-window-state.ts` | 新增 v2 schema、v1 迁移、纯解析 |
| `packages/shared/src/pet/window/chat-window-state.test.ts` | v2/v1/非法输入用例 |
| `packages/shared/src/pet/window/chat-window-ipc.ts` | 新增 4 个通道、2 个载荷 schema、桥方法 |
| `packages/shared/src/pet/window/chat-window-ipc.test.ts` | 通道常量与载荷校验 |
| `packages/shared/src/pet/window/voice-priority.ts` | 静音门控纯函数 |
| `packages/shared/src/pet/window/voice-priority.test.ts` | 优先级组合用例 |
| `packages/shared/src/pet/window/index.ts` | barrel 导出新文件 |
| `docs/plan/v6.5/contracts.md` | 契约正文 |
| `docs/plan/v6.5/README.md` | M0 状态更新（实现后） |

## 4. 验证

```powershell
pnpm --filter @wbfm/shared test
pnpm typecheck
pnpm check:lines
pnpm check:structure
pnpm check:cycles
```

预期：shared 全绿；桥类型与旧 preload 兼容（新方法可选）；无新增循环依赖；单文件 ≤300 行。

## 5. 完成定义

- T1–T6 全部通过；
- 旧 `petChatWindow` 桥对象不改动也能 typecheck；
- v1 状态文件解析不回归；
- 不新增 IPC 注册、preload 运行时、窗口或 UI 代码。

## 6. 实际结果（2026-12-03）

- `pnpm --filter @wbfm/shared test`：**89 文件 / 626 用例 PASS**（新增 11 条：窗口状态 4、IPC 3、静音门控 4）；
- `pnpm typecheck`：18/18 任务全绿（含旧 preload 对象满足可选桥方法）；
- `pnpm check:lines` / `check:structure` / `check:cycles`：通过；
- 结构调整：新契约收进 `packages/shared/src/pet/window/state/` 子域（含 barrel），`window` 直接文件保持 12 以内；
- 未新增 IPC 注册、preload 运行时、窗口或 UI 代码。
