# v6.5 M2 任务清单

> 规格：[spec.md](./spec.md)；契约：[../contracts.md](../contracts.md) §1–§3
> 状态：✅ 已完成（2026-12-03）

## 1. 状态 v2

- [x] 桌面 state 模块改用 shared `parsePetChatWindowState`（v2 严格解析 + v1 迁移）
- [x] 写回恒为 v2（bounds/pinned/muted/openOnLaunch）
- [x] 新增 `defaultPetChatWindowBounds`（主工作区右侧居中，420×640）

## 2. 驻留行为

- [x] `PetChatWindowResidency`：pin/mute/重置/快照/v2 落盘
- [x] 置顶使用 `setAlwaysOnTop(pinned, 'floating')`，开窗即应用
- [x] `PetChatWindowSnapper`：拖动结束 250ms 防抖、程序化 400ms 静默期
- [x] 吸附复用 `nearestEdgeWithin / edgeSnapPosition`，留 8px margin
- [x] 关闭写 `openOnLaunch=false`；退出且窗口开着写 `true`
- [x] `restoreOnLaunch`：仅 true 时打开，失败清标记

## 3. IPC / preload / 启动

- [x] 四通道注册，仅私聊窗 sender；载荷 `.strict()` 校验
- [x] preload 内联四通道 + 四个可选方法（门禁 require=electron 保持）
- [x] `pet-bootstrap` 导出 `restoreAppPetChatWindow`，主窗创建后延迟 1200ms 触发

## 4. Web 标题栏

- [x] 置顶按钮（`aria-pressed`，点按采用主进程返回值）
- [x] 重置按钮（只发意图，不自报坐标）
- [x] 旧桥缺少方法时隐藏按钮；普通浏览器仍整体不渲染

## 5. 单测

- [x] state：v1→v2 迁移、v2 往返、损坏/缺失返回 null、重置口径
- [x] residency：开窗应用置顶、setPinned/setMuted 落盘、重置 `setBounds`
- [x] openOnLaunch：退出 true / 用户关闭 false / 恢复失败清标记
- [x] snap：四边吸附、阈值外原样、副屏工作区、空数组
- [x] 管理器集成：拖动结束吸附并落盘；M5 系统外扩不写回
- [x] IPC：四通道 sender 校验、非法载荷拒绝
- [x] 标题栏：旧桥隐藏、状态同步、置顶/重置交互
- [x] 全量 pet 单测 166 条通过

## 6. 门禁

- [x] `pnpm typecheck`
- [x] `pnpm check:lines`（manager 296 / test 295 / preload 294 / index 299）
- [x] `pnpm check:structure`（chat-window 目录 12 个文件，未超预算）
- [x] `pnpm check:cycles`
- [x] `pnpm audit:patterns`

## 7. 真机

> 报告：`D:\caches\temp\wbfm-v65-m2-report.json`（11/11 PASS）、`wbfm-v65-m2-restore-report.json`（7/7 PASS）

- [x] 置顶：`getState().pinned=true`，标题栏 `aria-pressed=true`
- [x] 静音：`setMuted(true)` 状态记忆，未触发任何窗口层级/全局设置
- [x] 重置：状态与窗口实际位置回到主工作区右侧居中（420×640，±12 系统外扩）
- [x] 启动恢复：`openOnLaunch=true` 重启后自动打开并保留 bounds；用户关闭后写回 false
- [x] 状态文件从 v1 迁移并写回 v2
- [x] 贴边：真机拖动难以脚本化，由纯函数 + 管理器集成单测覆盖（吸附坐标、防抖、防自我触发）

## 8. 完成定义

- 状态 v2 可读写且兼容 v1；
- 置顶/重置/启动恢复在真机复现，位置尺寸零漂移；
- 不新增数据库表、不升备份 schema、不新增依赖。
