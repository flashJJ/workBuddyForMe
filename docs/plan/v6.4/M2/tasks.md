# v6.4 M2 任务清单

> 规格：[spec.md](./spec.md)；契约：[../contracts.md](../contracts.md) §2
> 状态：✅ 已完成（2026-12-02）

## 1. 契约（shared）

- [x] `voice-outlet.ts`：`VOICE_STATE_CHANNEL`、`voiceOwnerSnapshotSchema`、桥类型 `getState`
- [x] `voice-outlet.test.ts`：快照校验与旧 schema 不回归

## 2. 主进程

- [x] `main/pet/voice-outlet/voice-outlet-broker.ts`：状态机 + `isOwnerSender`
- [x] `main/pet/voice-outlet/voice-outlet-broker.test.ts`
- [x] `main/pet/voice-outlet/voice-outlet-ipc.ts`：claim/release/state 与 sender 角色
- [x] `main/pet/voice-outlet/voice-outlet-ipc.test.ts`
- [x] `main/pet/voice-outlet/voice-outlet-bootstrap.ts`：装配 broker + IPC
- [x] `pet-chat-window-manager.ts`：`onClosed` 回调与 `getWebContents`
- [x] `pet-chat-window-bootstrap.ts`：闭包传递 `onClosed`
- [x] `pet-manager.ts`：`setVoiceOwnerGuard`
- [x] `pet-ipc.ts`：`fromVoiceOwner` 用于 `pet:relay` 与 `pet:directive`
- [x] `__tests__/pet-manager-owner-guard.test.ts`：非 owner 中继被拒
- [x] `pet-bootstrap.ts`：创建 broker 并注入 guard

## 3. 渲染层

- [x] `features/voice/outlet/use-voice-outlet.ts`：getState/onOwner/claim/release + `isOwnerRef`
- [x] `features/voice/outlet/voice-outlet-owner.ts`（纯函数）+ 测试
- [x] `use-chat-voice-companion.tsx`：`voiceRole`、getter tts、丢帧、cancel、发送前 claim、ASR 门控
- [x] `chat-page.tsx`：`voiceRole` 替换 `suppressVoice`
- [x] `voice/runtime/index.ts`：barrel 导出

## 4. 验证

- [x] shared：86 文件 / 615 用例 PASS
- [x] desktop：voice-outlet + chat-window + bootstrap + manager 42 用例 PASS
- [x] web：chat-page + outlet + pet-bridge 16 用例 PASS
- [x] `pnpm typecheck`：18 任务全绿
- [x] `pnpm check:lines` / `check:structure` / `check:cycles`：通过
- [x] 真机：初始 main/0；私聊窗 claim → pet-chat/1（主窗收到 revoked）
- [x] 真机：主窗 claim → main/2（私聊窗收到 revoked）
- [x] 真机：私聊窗 owner 时发送，请求体 `voice:{tts:true}`；主窗发送先 claim（epoch 递增）再带 TTS
- [x] 真机：关私聊窗后主窗/桌宠仍在，owner 回 main

## 5. 完成定义

- M2 全部勾选，门禁全绿；
- 两窗任一时刻只有一个 owner；
- 未实现 M3/M4 内容；私聊窗 ASR 仍留 P1。
