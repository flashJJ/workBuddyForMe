# v6.5 M3 轻打扰 Spec

> 对应 `docs/plan/v6.5/README.md` §5 M3 与 [contracts.md](../contracts.md) §5
> 本里程碑只做「不吵你」：窗口级静音、安静/勿扰联动、失焦降级与优先级纯函数；
> 窗口驻留（M2）已完成，体验收口（M4）不在范围内。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | 标题栏静音按钮：只关本窗 TTS 与主动搭话，不写全局 `ttsEnabled` | 真机：状态/落盘/按钮一致，全局设置不变 |
| T2 | 静音随窗口状态 v2 记忆，重开保持；点按立即停播 | 真机：重开保持；单测：开启时回调停播 |
| T3 | 安静/勿扰联动：私聊窗作为 owner 时同样静默，恢复后不补播 | 真机：安静 60s 主动搭话 0 次，解除后恢复 |
| T4 | 失焦降级：失焦且 10 分钟无输入只暂停主动搭话，聚焦即恢复 | 单测：fake timers 覆盖阈值/输入重置/聚焦恢复 |
| T5 | 优先级固定 `quiet > muted > unfocused`，UI 只读结果 | 纯函数单测（M0）+ 门控 hook 单测 |
| T6 | 静音不影响另一窗口、全局设置与消息文本 | 单测：主窗 `enabled=false` 不读窗口状态 |

**不做**：打扰率统计、失焦阈值设置项、全局静音、跨窗静音同步、M4 按钮布局收口。

## 2. 实现

### 2.1 门控纯函数（M0 已冻结）

`resolvePetChatVoiceGate({ quiet, muted, unfocused })`：

| 输入 | ttsAllowed | proactiveAllowed | suppressedBy |
|---|---|---|---|
| quiet | false | false | `quiet` |
| muted | false | false | `muted` |
| 仅 unfocused | true | false | `unfocused` |
| 全部 false | true | true | `null` |

### 2.2 窗口门控 hook

新增 `usePetChatVoiceGate`（`page/pet-chat/`）：

- `enabled` 仅私聊独立窗为 true；主窗/普通浏览器不读取窗口状态，只看 `quiet`；
- 挂载后 `pet-chat:get-state` 同步 `muted`（旧壳缺失保持未静音）；
- `setMuted` 先本地生效并调用 `onMuted`（立即停播），再走 `pet-chat:set-muted` 落盘；失败保持本地状态；
- 失焦降级：监听 `focus/blur/pointerdown/keydown/wheel`，失焦满 `PET_CHAT_UNFOCUS_DEGRADE_MS`（10 分钟）置 `unfocused=true`；任意输入或聚焦立即恢复；
- 返回 `{ muted, setMuted, toggleMuted, gate }`，门控结果由纯函数计算。

### 2.3 语音伴侣接线

`useChatVoiceCompanion`：

- `ttsAllowedRef = ttsEnabled && gate.ttsAllowed`：请求 TTS 与在途音频帧都受门控；
- `voiceBridge.onAudio`：非 owner 或门控不允许时直接丢帧（静音期间不再冒出新声音）；
- 新增 effect：`gate.ttsAllowed=false` 时立即 `cancelPlayback()`，恢复后不补播；
- 主动搭话：`quiet = !gate.proactiveAllowed || !owner`，失焦降级只掐主动轮；
- 新增返回值：`muted`、`toggleMuted`、`ttsGated`（`ttsEnabled && gate.ttsAllowed`）；
- 事件脚本 TTS 改用 `ttsGated`，窗口静音期间不再申请语音。

### 2.4 主动轮中止

`useProactiveChat` 新增 effect：`quiet` 变为 true 时立即 `abortActive(true)`——中断在途请求、收起气泡、停掉未播完的 TTS，并清空武装（间隔计时器），恢复后按完整空闲阈值重新计时，不补播。

### 2.5 标题栏与页面

- `PetChatTitleBar` 新增静音按钮（`aria-pressed`、`aria-label` 随状态切换），仅当桥提供 `setMuted/getState` 且页面传入回调时渲染；
- `ChatPageHeader` 透传 `muted/onToggleMuted`；`ChatPage` 从 companion 取值；
- 静音按钮不进入全局设置，主窗与文字字幕不受影响。

## 3. 文件改动

| 文件 | 改动 |
|---|---|
| `apps/web/src/features/chat/page/pet-chat/use-pet-chat-voice-gate.ts` | 新增：静音记忆、失焦降级、门控结果 |
| `.../use-pet-chat-voice-gate.test.tsx` | 新增：优先级、持久化、阈值/输入重置/聚焦恢复 |
| `.../pet-chat-title-bar.tsx` | 静音按钮与 props |
| `.../pet-chat-title-bar.test.tsx` | 静音按钮渲染/交互 |
| `.../chat-page-header.tsx` | 透传静音状态 |
| `apps/web/src/features/chat/hooks/use-chat-voice-companion.tsx` | 门控接线、丢帧、停播、主动轮 quiet、ttsGated |
| `apps/web/src/features/chat/hooks/use-proactive-chat.ts` | quiet 生效时中止在途主动轮 |
| `apps/web/src/features/chat/hooks/__tests__/use-proactive-chat-quiet.test.tsx` | 新增：中止与不补播 |
| `apps/web/src/features/chat/page/chat-page.tsx` | 透传静音、事件脚本用 `ttsGated` |

## 4. 验证

```powershell
pnpm --filter @wbfm/web exec vitest run src/features/chat/page/pet-chat src/features/chat/hooks/__tests__
pnpm --filter @wbfm/web typecheck
pnpm check:lines / check:structure / check:cycles / audit:patterns
```

真机（CDP）：

- 静音按钮/状态/落盘/重开保持/取消静音 9/9 PASS，全局 `ttsEnabled` 不变；
- 勿扰 0 播报：私聊窗发送消息取得 owner，安静 60s 内 `/api/chat/proactive` 0 次；解除安静 90s 内 1 次（正对照）4/4 PASS。

失焦 10 分钟阈值无法在真机短时复现，由 fake timers 单测覆盖。
