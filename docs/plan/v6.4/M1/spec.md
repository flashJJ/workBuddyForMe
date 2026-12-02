# v6.4 M1 独立私聊窗 Spec

> 对应 `docs/plan/v6.4/README.md` §5 M1 与 [contracts.md](../contracts.md) §1/§5/§6
> 本里程碑只做「窗」：frameless 窗口、入口、位置记忆、关闭/回退；语音仲裁（M2）、跨窗同步（M3）、场戏与字幕（M4）不动。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | 桌宠私聊窗管理器：创建/复用/关闭 frameless 窗，加载 `/chat?pet=1&host=pet-window` | 单测：复用、回退、级联关闭 |
| T2 | 窗口状态：位置/尺寸/最大化记忆（userData JSON）、工作区夹取、首次在桌宠右侧 | 单测：默认值、越界夹取、损坏回落 |
| T3 | 入口改造：双击桌宠、右键「聊两句」、命令面板「和她说」→ 开窗；主窗不导航 | 单测 + 真机 |
| T4 | 私聊窗自绘标题栏：drag 区、回到工作台、最小化、关闭；无桥时不渲染 | 组件测试 |
| T5 | 私聊窗 UI 收口：隐藏工作台控件，保留消息/语音按钮/停止/重试 | E2E/真机 |
| T6 | M1 抑制双声：私聊窗关闭 TTS/自动朗读/ASR/主动搭话（M2 由 broker 接管） | 单测 + 真机无双声 |
| T7 | 回退与关闭语义：创建失败回落主窗 `/chat?pet=1`；关私聊窗不退出、不关桌宠；主窗关闭级联 | 单测 |

**不做**：VoiceOutletBroker（M2）、BroadcastChannel 跨窗同步（M3）、scene 执行与字幕播放对齐（M4）、私聊窗内嵌 3D。

## 2. 窗口规格

### 2.1 BrowserWindow 选项

```ts
{
  width: 420, height: 640, minWidth: 360, minHeight: 480,
  frame: false,
  transparent: false,
  roundedCorners: true,
  resizable: true,
  maximizable: false,
  fullscreenable: false,
  minimizable: true,
  show: false,
  backgroundColor: '#0f1115',
  title: '和她说',
  alwaysOnTop: false,
  autoHideMenuBar: true,
  webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, additionalArguments },
}
```

**决策变更（需确认）**：README 写「透明外框 + 不透明卡片」，但 Electron 在 Windows 上 `transparent: true` 与 `resizable: true` 冲突（透明窗不可缩放/可能整体失效）。M1 优先保证 P0 的「可缩放 + 稳定」：
- `transparent: false` + `roundedCorners: true`（Win11 系统圆角）；
- 内容卡片用 CSS 圆角/描边表达层次，不做外框阴影与亚克力；
- 「外框透明」留到 M3 体验收口再评估，本版不承诺。

### 2.2 URL 与加载

- URL：`${baseUrl}/chat?pet=1&host=pet-window`；
- `baseUrl`：生产 `boot.url`，开发 `DEV_SERVER_URL`；
- 生产 `win.loadURL`，开发 `loadWithDevRetry`（与主窗一致）；
- `additionalArguments` 生产注入 `--wbfm-token` / `--wbfm-base-url`，与主窗一致。

### 2.3 位置与状态

文件 `<userData>/pet-chat-window.json`（不进 DB、不进备份）：

```ts
interface PetChatWindowState {
  version: 1;
  bounds: { x: number; y: number; width: number; height: number };
  maximized: boolean; // M1 恒 false，字段保留
}
```

纯函数 `resolvePetChatWindowBounds(state, displays, anchor)`：

1. 尺寸夹取到 `[360, workArea.width] × [480, workArea.height]`；
2. 有历史坐标且与任一工作区重叠 ≥80px → 原样（仅夹进工作区）；
3. 否则有桌宠窗口 → 放桌宠右侧（`anchor.x + anchor.width + 12`），右越界则放左侧，纵向对齐并夹取；
4. 再否则主工作区右侧居中（`x = workArea.x + workArea.width - width - 24`）；
5. 文件损坏/版本不符 → 用 3/4 的默认位置，不阻断开窗。

写入时机：`moved`/`resized` 防抖 400ms、`close`、`prepareQuit`。

## 3. 进程与模块

### 3.1 shared

新增 `packages/shared/src/pet/window/chat-window-ipc.ts`：

```ts
export const PET_CHAT_OPEN_CHANNEL = 'pet-chat:open';
export const PET_CHAT_CLOSE_CHANNEL = 'pet-chat:close';
export const PET_CHAT_MINIMIZE_CHANNEL = 'pet-chat:minimize';
export const PET_CHAT_FOCUS_MAIN_CHANNEL = 'pet-chat:focus-main';

export interface WbfmPetChatWindowBridge {
  open(promptKey?: PetChatPromptKey): Promise<boolean>;
  close(): Promise<void>;
  minimize(): void;
  focusMain(): void;
}
```

`window/index.ts` barrel 追加导出；`chat-window.test.ts` 补通道常量断言。

### 3.2 desktop

| 文件 | 改动 |
|---|---|
| `main/pet/chat-window/pet-chat-window-state.ts`（新） | 常量、状态类型、load/save、`resolvePetChatWindowBounds` |
| `main/pet/chat-window/pet-chat-window-manager.ts`（新） | `PetChatWindowManager`：open/close/isOpen/focusMain/prepareQuit；内部 `createWindow`/`loadUrl` 可注入 |
| `main/pet/chat-window/pet-chat-window-ipc.ts`（新） | 4 通道注册与发送方校验（main/pet/chat 窗） |
| `main/pet/pet-manager.ts` | 新增 `setChatWindowOpener`、`isSender`、`getBounds`；右键「聊两句」优先开私聊窗，未注入时仍走 `requestPetChat` 旧路径 |
| `main/index.ts` | 创建 manager、注册 IPC、`petManager.setChatWindowOpener`、主窗 `closed` 级联、`before-quit` 清理 |
| `preload/index.ts` | 内联 4 个通道常量 + `petChatWindow` 桥（不引入 zod） |

Manager 关键行为：

- `open(promptKey?)`：已存在 → `restore/focus`，补发 promptKey，返回 true；
- 新建成功后 `ready-to-show` 再 `show()`；`did-finish-load` 后补发 pending promptKey；
- 创建/加载抛错 → `focusMain('/chat?pet=1')` 并返回 false（回退 v6.3）；
- `close()`：仅关私聊窗，不触发应用退出；
- `prepareQuit()`：落盘后 `destroy()`；
- `webContents.setWindowOpenHandler`：外链交系统浏览器，其余 deny（与主窗一致）。

IPC 发送方：

| 通道 | 允许来源 |
|---|---|
| `pet-chat:open` | 主窗、桌宠窗、私聊窗 |
| `pet-chat:close` / `pet-chat:minimize` / `pet-chat:focus-main` | 仅私聊窗 |

### 3.3 web

| 文件 | 改动 |
|---|---|
| `app/(main)/chat/page.tsx` | 解析 `host`（`parsePetChatHost`），传 `petWindowHost` |
| `features/chat/page/chat-page.tsx` | 新 prop；窗口态用标题栏替代 `ChatHeader`、隐藏头像栏；voice 以 `suppressVoice` 关闭 |
| `features/chat/page/pet-chat/pet-chat-title-bar.tsx`（新） | drag 区、标题、工作台/最小化/关闭按钮，无桥返回 null |
| `features/chat/page/pet-chat/use-pet-chat-window-bridge.ts`（新） | effect 后判断桥是否存在（SSR 首屏为 false） |
| `features/chat/hooks/use-chat-voice-companion.tsx` | 新参数 `suppressVoice?: boolean`：TTS 关闭、`onAudio` 不入队、ASR 不武装、主动搭话不发起 |
| `features/pet/pet-bridge.ts` | 新增 `getPetChatWindowBridge` / `openPetChatWindow`（无桥回退 `focusMain('/chat?pet=1')`） |
| `features/pet/pet-hit-regions.tsx` | 头部 `focusPath` 改为 `onActivate`（双击触发） |
| `features/pet/pet-stage.tsx` | 双击传 `openPetChatWindow()` |
| `features/command-palette/pet-commands.ts` | 新增「和她说」命令 |
| `types/electron.d.ts` | `wbfm.petChatWindow?: WbfmPetChatWindowBridge` |
| `packages/shared/src/i18n/messages/command-palette.ts` | zh/en 各一条 `petChat` 文案 |

私聊窗布局：

- `petMode` 继续隐藏侧栏、阶段条、召回条、任务模式、分享/搜索；
- 窗口态额外用标题栏替换聊天头部；保留消息列表、输入区、语音按钮（TTS 关闭但按钮保留占位）、停止/重试；
- 标题栏高 36px：左侧标题「和她说」，右侧「工作台」「—」「×」，按钮 `no-drag` 且带 aria-label；
- 无 preload 桥（普通浏览器）时渲染常规 `ChatHeader`，不显示窗口按钮（契约 §1）。

## 4. 入口与关闭语义

| 入口 | 行为 |
|---|---|
| 双击桌宠头部 | `window.wbfm.petChatWindow.open()`；失败由主进程回退主窗 `/chat?pet=1` |
| 右键「聊两句 → 问候/求安慰/陪我玩」 | `setChatWindowOpener` 注入时开窗并发送 `pet:chat-request` 预填草稿；未注入回退 v6.3 |
| 命令面板「和她说」 | `openPetChatWindow()`；无桥回退 `location.assign('/chat?pet=1')`（浏览器） |
| 关闭私聊窗 | 仅关窗；桌宠与主窗不动 |
| 主窗 `closed` | 级联关闭私聊窗，保证 `window-all-closed` 能退出 |
| 应用退出 | `prepareQuit` 落盘并销毁 |

主窗不导航、不重置会话与草稿：M1 不向主窗发送任何深链。

## 5. M1 语音抑制（临时，M2 替换）

私聊窗打开时：

- `useChatVoiceCompanion({ suppressVoice: true })`：
  - `effectiveTtsEnabled=false`（服务端不再合成，避免双份 TTS）；
  - `onAudio` 不入队（即使收到旧帧也不出声）；
  - handsfree `canArm=false`（不抢麦克风）；
  - 主动搭话不发起（不新增第二个主动轮）；
- 主窗行为不变；两窗可同时打开同一私聊会话，消息通过各自发送回合的 SSE 更新（M3 再做广播同步）。

## 6. 测试

| 层 | 用例 |
|---|---|
| shared | 通道常量与 host 解析（已有）不回归 |
| desktop state | 默认尺寸、越界夹取、桌宠右侧、损坏 JSON |
| desktop manager | 复用唤醒、promptKey 待加载补发、工厂抛错回退、主窗关闭级联、仅私聊窗可 close/minimize |
| desktop pet-manager | 注入 opener 后菜单「聊两句」走开窗；未注入走旧 `requestPetChat` |
| web | 标题栏无桥返回 null、三按钮调用桥；`openPetChatWindow` 无桥回退 |
| 真机 | 双击开窗、主窗 URL 不变、拖拽/缩放/最小化/关闭、关窗不退出、回退路径 |

门禁：`pnpm typecheck`、`pnpm check:lines`、`pnpm check:structure`、`pnpm check:cycles`，以及 shared/desktop/web 相关测试。

## 7. 风险与对策

| 风险 | 对策 |
|---|---|
| Windows 透明窗不可缩放 | M1 用非透明 frameless + `roundedCorners`；外框透明后置 |
| 私聊窗与主窗双声/抢麦 | M1 直接抑制私聊窗 TTS/ASR；M2 broker 再放开 |
| 私聊窗重复主动搭话 | `suppressVoice` 同时阻断主动轮 |
| 主窗隐藏时开窗抢焦点 | `open` 只 focus 私聊窗；「回到工作台」才聚焦主窗 |
| 多显示器坐标失效 | 打开前按工作区夹取，损坏回落默认位置 |
| 关闭主窗后残留私聊窗导致不退出 | 主窗首次开窗时挂 `closed` 级联关闭 |

## 8. 实际结果（2026-12-02）

- 装配方式调整：私聊窗在 `createAppPetManager` 内一并创建（`pet-chat-window-bootstrap.ts`），避免 `index.ts` 超出 300 行；主窗级联监听延后到首次 `open()` 挂接。
- UI 结构：`ChatPageHeader` 收进 `pet-chat/` 子域，`chat-page.tsx` 保持 ≤300 行；`chat-page` 仅传 `suppressVoice`。
- 单测：shared 86 文件 / 614 用例 PASS；desktop chat-window 15 用例 + pet-manager 12 用例 + bootstrap 3 用例 PASS；web title-bar / pet-bridge / chat-page / command-palette PASS。
- 门禁：`pnpm typecheck` 18 任务全绿；`check:lines` / `check:structure` / `check:cycles` 通过。
- 真机（dev Electron + CDP）：
  - 主窗 `/chat` 保持不动；桌宠窗调用 `petChatWindow.open()` 后新窗 URL 为 `/chat?pet=1&host=pet-window`；
  - 私聊窗标题栏「和她说 / 工作台 / — / ×」就位，会话侧栏与旧私聊头部不渲染；
  - 关闭私聊窗后主窗与桌宠仍在，`pet-chat-window.json` 落盘（bounds + maximized）；
  - 复开复用窗口并成功预填 `greet` 草稿。

