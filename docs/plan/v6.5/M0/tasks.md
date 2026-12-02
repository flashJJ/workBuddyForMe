# v6.5 M0 任务清单

> 规格：[spec.md](./spec.md)；契约：[../contracts.md](../contracts.md)
> 状态：✅ 已完成（2026-12-03）

## 1. 窗口状态 v2

- [x] `packages/shared/src/pet/window/state/chat-window-state.ts`：v2 schema、bounds schema、v1 迁移
- [x] `state/chat-window-state.test.ts`：v2 合法、v1 升级默认值、损坏/未知版本返回 null

## 2. 窗口状态 IPC

- [x] `chat-window-ipc.ts`：4 个通道常量 + 2 个载荷 schema
- [x] `WbfmPetChatWindowBridge` 追加可选方法（getState/setPinned/setMuted/resetPosition）
- [x] `chat-window-ipc.test.ts`：通道字面量、载荷合法/未知字段拒绝

## 3. 静音门控

- [x] `state/voice-priority.ts`：`resolvePetChatVoiceGate` 与抑制原因枚举
- [x] `state/voice-priority.test.ts`：quiet > muted > unfocused、仅失焦不阻塞手动朗读

## 4. ASR 租约

- [x] `contracts.md` §4：claim/revoked/release 时序与 VAD 重校准口径
- [x] 既有 `voice-outlet` 契约与单测不回归

## 5. 导出与类型

- [x] `packages/shared/src/pet/window/index.ts` barrel 导出 `./state`
- [x] `apps/web/src/types/electron.d.ts` 自动随桥类型生效（无需改）
- [x] `pnpm typecheck`：旧 preload 对象仍满足可选方法（18/18 任务）

## 6. 验证

- [x] `pnpm --filter @wbfm/shared test`：89 文件 / 626 用例
- [x] `pnpm check:lines` / `check:structure` / `check:cycles`
- [x] 不新增 IPC 注册、preload 运行时、窗口与 UI 代码

## 7. 完成定义

- T1–T6 全绿；
- v1 状态文件可迁移，旧桥对象不改也能编译；
- 进入 M1。
