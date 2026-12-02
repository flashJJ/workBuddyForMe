# v6.5 M3 任务清单

> 规格：[spec.md](./spec.md)；契约：[../contracts.md](../contracts.md) §5
> 状态：✅ 已完成（2026-12-03）

## 1. 门控 hook

- [x] 新增 `usePetChatVoiceGate`：静音记忆、`setMuted/toggleMuted`、门控结果
- [x] 仅私聊独立窗 `enabled=true` 读取窗口状态；主窗只看 quiet
- [x] 失焦降级：10 分钟阈值、输入重置、聚焦恢复
- [x] 静音先本地生效并回调停播，再落盘；旧壳/失败保持本地状态

## 2. 语音伴侣接线

- [x] `ttsAllowedRef = ttsEnabled && gate.ttsAllowed`
- [x] `onAudio` 在非 owner/门控不允许时丢帧
- [x] 门控关闭 TTS 时立即 `cancelPlayback`，恢复不补播
- [x] 主动搭话 `quiet = !proactiveAllowed || !owner`
- [x] 事件脚本 TTS 改用 `ttsGated`
- [x] 主动轮：quiet 生效时中止在途请求/气泡/TTS，不补播

## 3. 标题栏

- [x] 静音按钮（`aria-pressed`、`aria-label` 随状态）
- [x] 旧桥缺少 `setMuted/getState` 或未传回调时隐藏
- [x] 页面 → Header → 标题栏透传 `muted/onToggleMuted`

## 4. 单测

- [x] 门控 hook 6 条：主窗不读状态、挂载同步、切换停播+落盘、quiet 优先、10 分钟阈值、输入重置
- [x] 标题栏 6 条：旧桥隐藏、静音按钮状态与回调
- [x] 主动轮 1 条：quiet 中止在途且不补播
- [x] 相关 web 单测 50 条通过

## 5. 门禁

- [x] `pnpm --filter @wbfm/web typecheck`
- [x] `pnpm check:lines`（chat-page 299 / use-proactive-chat 300）
- [x] `pnpm check:structure`（pet-chat 目录 10 文件；相对导入避开自身 barrel 规则）
- [x] `pnpm check:cycles`
- [x] `pnpm audit:patterns`

## 6. 真机

> 报告：`D:\caches\temp\wbfm-v65-m3-mute-report.json`（9/9 PASS）、`wbfm-v65-m3-quiet-report.json`（4/4 PASS）

- [x] 静音按钮：`getState().muted=true`、按钮按下、状态文件 v2 `muted=true`
- [x] 全局 `ttsEnabled` 保持不变（真实接口前后对比）
- [x] 关闭重开保持静音；取消静音状态与落盘恢复
- [x] 勿扰 0 播报：私聊窗 owner 时安静 60s 主动搭话 0 次
- [x] 正对照：解除安静 90s 内主动搭话 1 次
- [x] 失焦 10 分钟阈值由 fake timers 单测覆盖（真机短时无法复现）

## 7. 完成定义

- 静音只作用于本窗，不写全局设置，重开保持；
- 安静/勿扰/失焦优先级由纯函数固定并单测；
- 勿扰期间主动搭话与 TTS 均为 0，恢复后按完整阈值重新计时；
- 不新增数据库表、不升备份 schema、不新增依赖。
