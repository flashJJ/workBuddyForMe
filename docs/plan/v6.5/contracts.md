# v6.5 契约冻结（M0）：私聊窗语音输入与桌面驻留

> 状态：🔒 已冻结（2026-12-03，M0）
> 本文件只冻结跨进程/跨窗口边界与纯函数口径；UI 细节与内部实现不在此列。

## 1. 窗口状态 v2

文件：`<userData>/pet-chat-window.json`

```ts
interface PetChatWindowState {
  version: 2;
  bounds: { x: number; y: number; width: number; height: number };
  pinned: boolean;
  muted: boolean;
  openOnLaunch: boolean;
}
```

规则：

- `bounds` 仍是「创建参数」，不是 `getBounds()` 的实测矩形；系统外扩不写回（沿用 v6.4 增量落盘）；
- 读取时先按 v2 解析；失败再按 v1 `{ version: 1, bounds, maximized }` 解析并补 `pinned/muted/openOnLaunch = false`，`maximized` 丢弃（本版不支持最大化）；
- 两者都失败（损坏、版本未知、字段非法）返回 `null`，由窗口管理器回落到默认位置，不阻断开窗；
- 写回恒为 v2；不写数据库、不进备份；
- 尺寸下限 360×480、工作区夹取规则不变。

写入时机：

| 字段 | 时机 |
|---|---|
| `bounds` | 关闭、退出、拖动/缩放结束（沿用 M5 增量） |
| `pinned` / `muted` | 用户点按后立即写入 |
| `openOnLaunch` | 退出时窗口开着 → `true`；用户主动关闭窗口 → `false`；启动恢复失败 → `false` |

## 2. 私聊窗状态 IPC

| 通道 | 方向 | 载荷 | 返回 |
|---|---|---|---|
| `pet-chat:get-state` | 私聊窗 → 主进程 | 无 | `PetChatWindowState` |
| `pet-chat:set-pinned` | 私聊窗 → 主进程 | `{ pinned: boolean }` | `PetChatWindowState` |
| `pet-chat:set-muted` | 私聊窗 → 主进程 | `{ muted: boolean }` | `PetChatWindowState` |
| `pet-chat:reset-position` | 私聊窗 → 主进程 | 无 | `PetChatWindowState` |

约束：

- 四个通道都只接受**当前私聊窗**的 sender；其他窗口调用返回 `null`，状态不变；
- 载荷 schema `.strict()`，未知字段拒绝；
- 返回的是写入后的完整状态（含 `bounds`），渲染层不自行推断；
- preload 桥新增方法为**可选**：旧桌面端没有这些方法时，渲染层隐藏置顶/静音按钮，不报错。

## 3. 窗口驻留语义

### 3.1 置顶

- `pinned=true` → `setAlwaysOnTop(true, 'floating')`；`false` → `setAlwaysOnTop(false)`；
- 使用 `floating` 层级，不与桌宠的 `screen-saver` 层级争抢；
- 默认 `false`；不提供全局「所有窗口置顶」开关。

### 3.2 贴边

- 只在**拖动结束**判定一次，不做滑行与惯性；
- 以窗口中心点所在工作区为准；最近边距离 ≤ `SNAP_ENTER_PX`（12 DIP）时吸附，留 `PET_EDGE_MARGIN`（8 DIP）；
- 复用 `apps/desktop/src/main/pet/pet-throw-physics.ts` 的 `nearestEdgeWithin / edgeSnapPosition`，不复制坐标算法；
- 吸附后位置按窗口状态工具落盘；不做「拖到顶部最大化」。

### 3.3 多显示器与重置

- 打开时按保存坐标中心点所属工作区夹取；中心不在任何工作区 → 回落主工作区；
- 跨屏拖动后以新中心点所属工作区为准，保存新的 bounds；
- 「重置位置」= 主工作区右侧、垂直居中、默认尺寸 420×640，并清除贴边状态。

### 3.4 启动恢复

- 仅当 `openOnLaunch=true` 时，主窗 `ready` 后延迟打开私聊窗；
- 打开失败（无桥、权限异常）→ 写回 `openOnLaunch=false`，静默跳过，不弹错误；
- 不提供「每次启动都打开」的无条件选项。

## 4. ASR 租约

复用 v6.4 的 `VoiceOutletBroker`，不新增麦克风通道。

```mermaid
sequenceDiagram
  participant P as 私聊窗
  participant B as VoiceOutletBroker
  participant M as 主窗
  P->>B: voice:claim { reason: 'asr' }
  B-->>P: granted(owner=pet-chat, epoch=n)
  B-->>M: revoked(owner=pet-chat, epoch=n)
  Note over P: 武装 VAD（唯一采集管线）
  M->>B: voice:claim { reason: 'send' }
  B-->>M: granted(owner=main, epoch=n+1)
  B-->>P: revoked(owner=main, epoch=n+1)
  Note over P: 停 VAD / 丢弃在途 ASR / 电平归零
```

规则：

1. 武装前必须 `claim({ requestId, reason: 'asr' })`；`granted=false`（未注册窗口）不得武装；
2. 只有当前 owner 可以持有 VAD 采集；两个窗口都武装时，后者 claim 会撤销前者；
3. 收到 `revoked`：停止 VAD、abort 在途 ASR、作废识别轮次、清空段缓冲、电平归零；不调用 `release`（broker 已易主）；
4. 主动解除武装或窗口关闭：best-effort `release`；非 owner 调用是 no-op；
5. 重新获得 owner 后重新校准 VAD：由 `useVadMonitor` 的 effect 重建天然完成（detector/buffer 重置）；
6. `reason` 只用于诊断，`send` 与 `asr` 的仲裁规则一致；
7. 识别文本进入**当前窗口**的会话并直接发送；跨窗不迁移会话。

## 5. 静音门控

窗口级静音优先级为纯函数，输入三个布尔量，输出两类权限：

```ts
type PetVoiceSuppressReason = 'quiet' | 'muted' | 'unfocused';

interface PetChatVoiceGate {
  ttsAllowed: boolean;
  proactiveAllowed: boolean;
  suppressedBy: PetVoiceSuppressReason | null;
}

resolvePetChatVoiceGate({ quiet, muted, unfocused }): PetChatVoiceGate
```

| 输入 | ttsAllowed | proactiveAllowed | suppressedBy |
|---|---|---|---|
| `quiet=true` | false | false | `quiet` |
| `quiet=false, muted=true` | false | false | `muted` |
| 仅 `unfocused=true` | true | false | `unfocused` |
| 全部 false | true | true | `null` |

规则：

- 优先级固定 `quiet > muted > unfocused`；
- `quiet` 来自现有安静/勿扰/睡眠门控，私聊窗与主窗同口径；
- `muted` 是窗口级偏好，写入窗口状态 v2，**不写全局 `ttsEnabled`**；点按静音立即 `cancel` 当前播放；
- `unfocused` 由窗口失焦 10 分钟且无输入产生，只暂停主动搭话，不阻止手动朗读；
- 门控只影响本窗，不影响另一窗口的消息、字幕与播放。

## 6. 兼容性

- 旧桌面端没有 `pet-chat:set-pinned / set-muted / reset-position / get-state` 时，渲染层按可选桥降级，隐藏对应按钮；
- v1 窗口状态文件可读可迁移，不因升级丢失位置；
- `voice:claim/release/owner/state` 通道与 schema 不变；
- 数据库 schema 67、备份 schema 10 均不变；
- 不新增 HTTP API、MCP 工具、依赖或内置资产。

## 7. 本版明确不做

- 窗口最大化（拖顶、双击标题栏均不支持）；
- 私聊窗内嵌 3D 形象；
- 打扰率统计面板；
- 云端 ASR/TTS；
- 移动端/远程私聊。
