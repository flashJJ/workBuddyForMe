# v6.4 M1 任务清单

> 规格：[spec.md](./spec.md)；契约：[../contracts.md](../contracts.md)
> 状态：✅ 已完成（2026-12-02）

## 1. 契约与桥（shared / preload）

- [x] `packages/shared/src/pet/window/chat-window-ipc.ts`：4 个通道常量 + `WbfmPetChatWindowBridge`
- [x] `packages/shared/src/pet/window/index.ts`：barrel 导出
- [x] `packages/shared/src/pet/window/chat-window.test.ts`：通道常量断言
- [x] `apps/desktop/src/preload/index.ts`：内联通道常量，暴露 `wbfm.petChatWindow`
- [x] `apps/web/src/types/electron.d.ts`：`petChatWindow?: WbfmPetChatWindowBridge`

## 2. 桌面窗口（desktop）

- [x] `main/pet/chat-window/pet-chat-window-state.ts`：状态读写 + `resolvePetChatWindowBounds`
- [x] `main/pet/chat-window/pet-chat-window-state.test.ts`
- [x] `main/pet/chat-window/pet-chat-window-manager.ts`：创建/复用/关闭/回退/位置落盘/promptKey 补发
- [x] `main/pet/chat-window/pet-chat-window-manager.test.ts`
- [x] `main/pet/chat-window/pet-chat-window-ipc.ts`：通道注册 + 发送方校验
- [x] `main/pet/chat-window/pet-chat-window-ipc.test.ts`
- [x] `main/pet/chat-window/pet-chat-window-bootstrap.ts`：装配、主窗级联、before-quit 清理
- [x] `main/pet/pet-manager.ts`：`setChatWindowOpener` / `isSender` / `getBounds`；菜单「聊两句」接线
- [x] `main/pet/pet-bootstrap.ts`：创建桌宠时一并装配私聊窗
- [x] `main/pet/pet-types.ts`：`MainWindowLike.once`（级联监听）
- [x] `main/pet/pet-manager.test.ts`：opener 命中、`isSender`、`getBounds`

## 3. 私聊窗 UI（web）

- [x] `app/(main)/chat/page.tsx`：解析 `host` → `petWindowHost`
- [x] `features/chat/page/pet-chat/pet-chat-title-bar.tsx` + `use-pet-chat-window-bridge.ts`
- [x] `features/chat/page/pet-chat/chat-page-header.tsx`：标题栏/常规头部二选一
- [x] `features/chat/page/chat-page.tsx`：窗口态传 `suppressVoice`、隐藏头像栏
- [x] `features/chat/hooks/use-chat-voice-companion.tsx`：`suppressVoice` 抑制 TTS/音频入队/ASR/主动搭话
- [x] `features/chat/page/pet-chat/pet-chat-title-bar.test.tsx`

## 4. 入口（web）

- [x] `features/pet/pet-bridge.ts`：`getPetChatWindowBridge` / `openPetChatWindow`（含浏览器回退）
- [x] `features/pet/pet-hit-regions.tsx`：`focusPath` → `onActivate`
- [x] `features/pet/pet-stage.tsx`：双击开私聊窗
- [x] `features/command-palette/pet-commands.ts`：新增「和她说」命令
- [x] `packages/shared/src/i18n/messages/command-palette.ts`：zh/en 文案
- [x] web 单测：`openPetChatWindow` 回退

## 5. 验证

- [x] `pnpm --filter @wbfm/shared test`：86 文件 / 614 用例 PASS
- [x] desktop 单测：chat-window 15 + pet-manager 12 + bootstrap 3 PASS
- [x] web 单测：title-bar / pet-bridge / chat-page / command-palette PASS
- [x] `pnpm typecheck`：18 任务全绿
- [x] `pnpm check:lines` / `pnpm check:structure` / `pnpm check:cycles`：通过
- [x] 真机：双击入口等价调用开窗、主窗 URL `/chat` 不变、标题栏/工作台/最小化/关闭就位
- [x] 真机：关窗后主窗与桌宠仍在、状态落盘 `pet-chat-window.json`
- [x] 真机：复开复用同一窗口并预填 promptKey 草稿「今天过得怎么样？」

## 6. 完成定义

- T1–T7 全部通过，门禁全绿；
- 私聊窗只关窗不退出，主窗关闭可级联退出；
- 未实现 M2/M3/M4 内容（broker、广播、scene、字幕播放对齐）。
