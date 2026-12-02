# v6.5 M2 窗口驻留 Spec

> 对应 `docs/plan/v6.5/README.md` §5 M2 与 [contracts.md](../contracts.md) §1–§3
> 本里程碑只做「窗口驻留」：置顶、贴边、多显示器、重置位置、启动恢复与状态 v2；
> 窗口级静音的行为门控（M3）、最大化、内嵌形象不在范围内。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | 窗口状态升级 v2（`bounds/pinned/muted/openOnLaunch`），v1 自动迁移 | 单测：v1 读入补默认值、写回 v2 |
| T2 | 置顶开关：标题栏按钮 + `floating` 层级，默认关，随状态记忆 | 单测 + 真机：pin 后状态与窗口层级正确 |
| T3 | 拖动结束贴边：250ms 防抖，最近边 ≤12 DIP 吸附，留 8px margin | 纯函数单测 + 管理器集成单测 |
| T4 | 多显示器：按保存坐标中心点所属工作区夹取；跨屏拖动记忆新屏 | 单测：副屏坐标不越界 |
| T5 | 重置位置：主工作区右侧、垂直居中、默认 420×640 | 单测 + 真机：`setBounds` 与状态一致 |
| T6 | 启动恢复：仅上次退出时开着才打开；失败清标记、静默跳过 | 单测 + 真机：重启后自动回来 |
| T7 | IPC 四通道（get-state/set-pinned/set-muted/reset-position）仅私聊窗可调 | 单测：sender 与载荷严格校验 |
| T8 | preload 四个方法为可选桥，旧桌面端自动隐藏按钮 | 单测：旧桥不渲染置顶/重置 |

**不做**：窗口最大化（含拖顶/双击）、窗口级静音的播报门控（M3）、失焦降级（M3）、识别结果入草稿（P1）。

## 2. 实现

### 2.1 状态 v2 与迁移

`packages/shared` 的 `petChatWindowStateSchema` 是真源，桌面侧只做 best-effort 文件读写：

- 读取：先按 v2 严格解析，失败再按 v1 `{version:1,bounds,maximized}` 解析并补默认值；都失败返回 `null`，开窗回落到默认位置；
- 写回恒为 v2，`version` 由常量写入，调用方不需要自己拼；
- 文件仍在 `<userData>/pet-chat-window.json`，不进数据库与备份。

写入时机：

| 字段 | 时机 |
|---|---|
| `bounds` | 关闭、退出、拖动/缩放 400ms 防抖、吸附/重置后 |
| `pinned` / `muted` | 用户点按后立即写入 |
| `openOnLaunch` | 退出时窗口开着 → `true`；用户关闭 → `false`；恢复失败 → `false` |

### 2.2 模块拆分（行数预算）

`chat-window/` 目录预算 12 个文件，manager 与测试都必须 ≤300 行，因此按职责拆分：

| 文件 | 职责 |
|---|---|
| `pet-chat-window-state.ts` | v2 读写、工作区夹取、默认位置、增量归一化（纯函数） |
| `pet-chat-window-factory.ts` | URL、窗口选项（含 `alwaysOnTop`）、真实 BrowserWindow 工厂 |
| `pet-chat-window-residency.ts` | 驻留状态：pin/mute/重置意图、状态快照、v2 落盘 |
| `pet-chat-window-snap.ts` | 吸附纯函数 + 拖动结束调度（防抖、程序化静默期） |
| `pet-chat-window-geometry.ts` | v6.4 增量几何（未改） |
| `pet-chat-window-manager.ts` | 窗口生命周期与装配，对外暴露 IPC 动作面 |
| `pet-chat-window-ipc.ts` / `bootstrap.ts` | 通道校验与接线 |

`pet-chat-window-snap.ts` 复用 `pet-throw-physics` 的 `nearestEdgeWithin / edgeSnapPosition` 与 `pet-state.PET_EDGE_MARGIN`，不复制坐标算法。

### 2.3 贴边

- 只监听 `moved`（拖动），`resized` 只增量落盘；
- 拖动结束 250ms 后判定一次：以**落盘基准矩形**计算（创建参数口径），避免 Windows 高 DPI 外扩被写回；
- 窗口中心点所在工作区为准；最近边距离 ≤ `SNAP_ENTER_PX`（12）时吸附到 `PET_EDGE_MARGIN`（8）；
- 程序化 `setBounds`（吸附/重置）后 400ms 内不再触发吸附，防止自我触发；
- 吸附后立即落盘，几何基准同步重置（`geometry.start`）。

### 2.4 置顶与静音

- `setPinned(true)` → `win.setAlwaysOnTop(true, 'floating')`；`false` → 关闭；
- 开窗时按已载入状态把 `alwaysOnTop` 传给窗口选项，避免先显示再跳层；
- `setMuted` 本里程碑只记忆到状态 v2，不广播、不改全局 `ttsEnabled`；播报门控在 M3 接。

### 2.5 IPC 与 preload

四个通道都只接受当前私聊窗 sender，其他窗口返回 `null`；载荷 schema `.strict()`：

```ts
getState(): Promise<PetChatWindowState>;
setPinned(pinned: boolean): Promise<PetChatWindowState>;
setMuted(muted: boolean): Promise<PetChatWindowState>;
resetPosition(): Promise<PetChatWindowState>;
```

preload 因 sandbox 限制内联通道字面量，方法为可选；渲染层 `bridge.setPinned && bridge.getState` 同时存在才渲染置顶按钮。

### 2.6 启动恢复

- `pet-bootstrap` 持有 chat manager 引用，主窗 `createWindow` 完成后延迟 1200ms 调 `restoreOnLaunch()`；
- `restoreOnLaunch`：`openOnLaunch=false` 或已开窗直接返回；打开失败（窗口工厂异常等）写回 `openOnLaunch=false`，不弹错误；
- 用户关窗 = 不再需要，关闭时立即写 `false`；退出（`before-quit`）时窗口开着才写 `true`。

### 2.7 标题栏 UI

`PetChatTitleBar` 挂载后调 `getState()` 同步 `pinned`；新增按钮：

- **置顶**：`aria-pressed` 表达状态，点按后采用主进程返回值；
- **重置**：调用 `resetPosition()`，不传坐标（渲染层不能自报位置）；
- 旧桥缺少方法时两个按钮都不渲染，普通浏览器仍整体不渲染。

## 3. 文件改动

| 文件 | 改动 |
|---|---|
| `packages/shared/src/pet/window/*` | M0 已冻结的 v2 schema/通道，本里程碑只消费 |
| `apps/desktop/src/main/pet/chat-window/pet-chat-window-state.ts` | 改用 shared v2 parser，新增 `defaultPetChatWindowBounds` |
| `.../pet-chat-window-factory.ts` | 新增：URL/选项/默认工厂（含 pinned 选项） |
| `.../pet-chat-window-residency.ts` | 新增：pin/mute/重置/快照/v2 落盘 |
| `.../pet-chat-window-snap.ts` | 新增：吸附纯函数 + 防抖调度 |
| `.../pet-chat-window-manager.ts` | 接入 residency/snapper，新增状态动作与启动恢复 |
| `.../pet-chat-window-ipc.ts` | 新增四通道与 sender/载荷校验 |
| `.../pet-chat-window-bootstrap.ts` | 注册四通道动作 |
| `apps/desktop/src/main/pet/pet-bootstrap.ts` | 持有 manager，导出 `restoreAppPetChatWindow` |
| `apps/desktop/src/main/index.ts` | 主窗创建后触发启动恢复 |
| `apps/desktop/src/preload/index.ts` | 内联四通道与四个桥方法 |
| `apps/web/src/features/chat/page/pet-chat/pet-chat-title-bar.tsx` | 置顶/重置按钮与状态同步 |

## 4. 验证

```powershell
pnpm --filter @wbfm/desktop exec vitest run src/main/pet
pnpm --filter @wbfm/web exec vitest run src/features/chat/page/pet-chat
pnpm typecheck
pnpm check:lines
pnpm check:structure
pnpm check:cycles
pnpm audit:patterns
```

真机（CDP，双窗口）：置顶 → `getState().pinned=true` 且按钮 `aria-pressed`；重置 → 窗口回到主工作区右侧居中；重启后按 `openOnLaunch` 自动恢复；贴边由纯函数 + 管理器集成单测覆盖。
