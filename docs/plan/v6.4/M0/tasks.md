# v6.4 M0 Tasks

## T1 语音出口契约

- [x] `pet/window/voice-outlet.ts`：通道常量、角色/原因/状态枚举
- [x] `voiceClaimRequestSchema` / `voiceReleaseRequestSchema` / `voiceClaimResultSchema` / `voiceOwnerEventSchema`
- [x] `WbfmVoiceBridge` 类型
- [x] `voice-outlet.test.ts`：合法载荷、未知字段、非法角色/epoch

## T2 私聊窗 query

- [x] `pet/window/chat-window.ts`：`PET_CHAT_WINDOW_HOST` / `PET_CHAT_WINDOW_HOST_PARAM` / `parsePetChatHost`
- [x] `chat-window.test.ts`：合法、缺省、未知、大小写

## T3 跨窗广播

- [x] `pet/window/chat-broadcast.ts`：频道名、reason 枚举、消息 schema
- [x] `chat-broadcast.test.ts`：合法消息、未知 reason、缺字段

## T4 场戏回执扩展

- [x] `receipt.ts`：`skipped` 可选字段
- [x] `constants.ts`：`PET_SCENE_INLINE_UNSUPPORTED_DETAIL`
- [x] `performance.test.ts`：`skipped` 接受/非法项拒绝、旧回执不回归

## T5 桥类型

- [x] `packages/shared/src/pet.ts` 导出新契约
- [x] `apps/web/src/types/electron.d.ts` 增加 `voice?: WbfmVoiceBridge`
- [x] `pnpm typecheck`

## T6 门禁

- [x] `pnpm --filter @wbfm/shared test`（86 文件 / 613 用例）
- [x] `pnpm check:lines`
- [x] `pnpm check:structure`
- [x] `pnpm check:cycles`
