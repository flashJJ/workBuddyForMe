# v6.4 M0 契约冻结 Spec

> 对应 `docs/plan/v6.4/README.md` §5 M0 与 [contracts.md](../contracts.md)
> 本里程碑只冻结契约与纯函数，不实现窗口、broker 或场景执行。

## 1. 目标

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | 语音出口契约：通道名、claim/release/owner 载荷、窗口角色、状态机枚举 | zod 校验 + 单测 |
| T2 | 私聊窗 query 契约：`host=pet-window` 解析 | 纯函数 + 单测 |
| T3 | 跨窗广播契约：频道名、消息 schema、reason/kind 枚举 | zod 校验 + 单测 |
| T4 | 场戏回执扩展：`skipped` 可选字段、内联 scene 错误 detail 常量 | receipt 单测 + 既有回执不回归 |
| T5 | 桥类型：`window.wbfm.voice` 类型声明（实现留 M2） | typecheck 通过 |
| T6 | barrel 导出：`@wbfm/shared/pet` 可引用全部新契约 | 单测导入路径通过 |

**不做**：不新增 IPC 注册、不改 preload 运行时、不创建窗口、不改执行器、不改 UI。

## 2. 契约

### 2.1 语音出口

`packages/shared/src/pet/voice-outlet.ts`：

```ts
export const VOICE_CLAIM_CHANNEL = 'voice:claim';
export const VOICE_RELEASE_CHANNEL = 'voice:release';
export const VOICE_OWNER_CHANNEL = 'voice:owner';
export const VOICE_WINDOW_ROLES = ['main', 'pet-chat'] as const;
export const VOICE_CLAIM_REASONS = ['send', 'asr'] as const;
export const VOICE_OWNER_STATES = ['granted', 'revoked', 'released'] as const;

voiceClaimRequestSchema   = { requestId: 1..64, reason: enum }
voiceReleaseRequestSchema = { requestId: 1..64 }
voiceClaimResultSchema    = { granted: boolean, ownerId: role, epoch: int >= 0 }
voiceOwnerEventSchema     = { ownerId: role, epoch: int >= 0, state: enum }

interface WbfmVoiceBridge {
  claim(request): Promise<VoiceClaimResult>;
  release(request): Promise<void>;
  onOwner(cb: (event: VoiceOwnerEvent) => void): () => void;
}
```

约束：

- 所有 schema `.strict()`，未知字段拒绝；
- `requestId` 上限 64，和表演指令同口径；
- `epoch` 非负整数；`ownerId` 只能 `main / pet-chat`；
- 类型只依赖 zod，不引入 electron / React。

### 2.2 私聊窗 query

`packages/shared/src/pet/chat-window.ts`：

```ts
export const PET_CHAT_WINDOW_HOST = 'pet-window';
export const PET_CHAT_WINDOW_HOST_PARAM = 'host';
export function parsePetChatHost(value: string | null | undefined): 'pet-window' | null;
```

约束：未知值/空值返回 `null`，调用方按 v6.3 紧凑模式处理；大小写敏感。

### 2.3 跨窗广播

`packages/shared/src/pet/chat-broadcast.ts`：

```ts
export const PET_CHAT_BROADCAST_CHANNEL = 'wbfm-chat';
export const CHAT_BROADCAST_REASONS = ['message', 'title', 'deleted', 'stopped'] as const;

chatBroadcastMessageSchema = {
  type: 'conversation-updated',
  conversationId: 1..120,
  kind: 'work' | 'pet',
  reason: enum,
  at: int >= 0,
} // .strict()
```

### 2.4 场戏回执

`packages/shared/src/schemas/pet/performance/receipt.ts` 追加可选字段：

```ts
skipped?: {
  kinds: string[];   // 1..40 字符，最多 16 项
  actors: string[];  // 1..80 字符，最多 16 项
};
```

`constants.ts` 追加：

```ts
export const PET_SCENE_INLINE_UNSUPPORTED_DETAIL = 'inline-scene-unsupported';
```

约束：`skipped` 只允许出现在合法回执中，不改变 `completed/rejected` 的既有校验；旧回执无该字段仍然通过。

## 3. 文件改动

| 文件 | 改动 |
|---|---|
| `packages/shared/src/pet/voice-outlet.ts` | 新增通道/枚举/schema/桥类型 |
| `packages/shared/src/pet/voice-outlet.test.ts` | 新增 3–4 条校验用例 |
| `packages/shared/src/pet/chat-window.ts` | 新增 host 常量与解析 |
| `packages/shared/src/pet/chat-window.test.ts` | 新增解析用例 |
| `packages/shared/src/pet/chat-broadcast.ts` | 新增频道/schema |
| `packages/shared/src/pet/chat-broadcast.test.ts` | 新增消息校验用例 |
| `packages/shared/src/schemas/pet/performance/receipt.ts` | `skipped` 可选字段 |
| `packages/shared/src/schemas/pet/performance/constants.ts` | inline scene detail |
| `packages/shared/src/schemas/pet/performance.test.ts` | `skipped` 接受/拒绝 |
| `packages/shared/src/pet.ts` | barrel 导出 |
| `apps/web/src/types/electron.d.ts` | `voice?: WbfmVoiceBridge` |

## 4. 验证

```powershell
pnpm --filter @wbfm/shared test
pnpm typecheck
pnpm check:lines
pnpm check:structure
pnpm check:cycles
```

预期：shared 全绿；类型检查覆盖新桥；无新增循环依赖；单文件 ≤300 行。

## 5. 完成定义

- T1–T6 全部通过；
- 旧回执、旧 pet barrel 导入不回归；
- 不新增运行时 IPC/窗口代码；
- `tasks.md` 全部勾选后汇总，等待 M1 启动。

## 6. 实际结果（2026-12-02）

- `pnpm --filter @wbfm/shared test`：**86 文件 / 613 用例 PASS**（新增 10 条：voice outlet 4、chat window 2、broadcast 3、receipt skipped 1）；
- `pnpm typecheck`：10 包全绿；
- `pnpm check:lines` / `check:structure` / `check:cycles`：通过；
- 结构调整：契约文件收进 `packages/shared/src/pet/window/` 子域（含 barrel），避免 `pet` 直接文件超 12；`pet.ts` 保持 283 行；
- 未新增 IPC 注册、preload 运行时、窗口或执行器代码。
