# v5.6 规格：在身边

> 状态：规划中（2026-11-27），待 M0 评审
> 关联：[选题](./README.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 原则：不改工作台地基；不默认采集输入；不重写桌宠渲染；presence 只影响 idle 层。

## 1. 目标

1. 桌宠在用户不发起对话时也能感知“是否在工作”，用轻量待机变化表达在场；
2. 输入态默认关闭、只取聚合、随时暂停，锁屏/勿扰自动收敛；
3. 首启先见到桌宠，AI 配置可稍后；无 Key 也能完成首次互动；
4. 工作信号映射为身体动作，气泡只做补充；
5. 提供连续缩放、不透明度与安静模式；
6. 零迁移，旧库与旧备份兼容。

## 2. 非目标

- 不采集原始键值、窗口标题、屏幕内容；
- 不默认开启 presence；不把密码框自动识别作为本版门槛；
- 不重写 L1/L2/L3 动效运行时与 `composer`/区域所有权；
- 不改变主窗 chat/voice 唯一订阅者与桌宠瘦终端定位；
- 不做 Tauri、macOS/Linux 桌宠、移动端、3D 手办、AI 皮肤；
- 不做公开分发与在线试玩。

## 3. 架构总览

```mermaid
flowchart TB
  subgraph Main["Electron 主进程"]
    A["PetActivitySampler<br/>4Hz 鼠标/空闲/锁屏"] --> B["PresenceEngine<br/>四态 + 滞回"]
    B --> C["PrivacyGate<br/>开关/暂停/锁屏/勿扰"]
    C --> D["pet:presence"]
    E["PetManager<br/>窗口/菜单/状态"] --> D
  end
  subgraph Renderer["/pet 渲染层"]
    D --> F["usePetPresence"]
    G["useWorkSignals<br/>SSE"] --> H["WorkStateMapper"]
    H --> F
    F --> I["BehaviorRunner / ActionExecutor<br/>复用现有 idle 层"]
    I --> J["Live2D / VRM"]
    K["useSettingsSync"] --> L["pet:presence-config"]
    L --> C
  end
```

分层约束：

- 主进程只产生活动样本与状态，不解释情绪、不做表演；
- 渲染层合并工作信号，用现有动效运行时表演；
- 隐私门在主进程，关闭即停止采样，渲染层拿不到原始输入；
- presence 只影响 idle 层选择，不打断剧本、语音、坐姿、道具与触摸动作。

## 4. 在场信号层

### 4.1 Tier 1（v5.6，无原生依赖）

新增 `apps/desktop/src/main/pet/pet-activity.ts`。

数据源：

| 数据 | 来源 | 用途 |
|---|---|---|
| 鼠标位移 | `screen.getCursorScreenPoint()` | 计算 `mousePxPerSec` |
| 系统空闲 | `powerMonitor.getSystemIdleTime()` | `idleSeconds` |
| 锁屏/休眠 | `powerMonitor` lock/suspend/resume | `locked` / 暂停 |
| 工作信号 | 渲染层 `useWorkSignals`（不进入主进程） | 由渲染层合并为 `working` |

采样规则：

- 启用时 4Hz；禁用时不创建定时器；
- 内存中保留最近 60 个样本（约 15 秒），不落盘；
- 暂停/关闭立即清空缓冲；
- 不记录坐标历史、窗口标题、按键、屏幕内容。

样本契约见 [contracts.md](./contracts.md#2-共享类型)。

### 4.2 Tier 2（v5.7 spike，可选）

新增 `apps/desktop/src/main/pet/pet-input-provider.ts` 接口，候选实现：

- `uiohook-napi`；
- 最小 N-API `SetWindowsHookEx`；
- 若现有 nut-js 生态有可复用监听能力，优先复用。

只产出 5 秒窗口的按键计数与连续输入段长度，不产出键值、组合键、文本。Spike 验收：

| 项 | 门槛 |
|---|---|
| Electron 45 / Windows 10/11 x64 打包态 | 可加载、可卸载 |
| 4 小时长跑 | CPU < 1%，无常驻增长 |
| Defender | 不报毒，无需管理员权限 |
| 反作弊游戏 | 一键暂停后钩子真正卸载 |
| 退出/卸载 | 无残留 |

不通过则放弃 Tier 2，保留 Tier 1；不影响 v5.6 与 v5.7 的 MCP/OBS。

## 5. PresenceEngine

新增 `apps/desktop/src/main/pet/pet-presence.ts`，纯函数优先。

```mermaid
stateDiagram-v2
  [*] --> away
  away --> idle: 鼠标活动
  idle --> active: 15s 内持续活动
  active --> working: 工作信号 busy
  working --> active: 工作结束
  active --> idle: 60s 无活动
  idle --> away: 120s 无活动 / 锁屏
  working --> away: 120s 无活动 / 锁屏
```

| 状态 | 判定（建议阈值） | 表演（优先复用） |
|---|---|---|
| `active` | 15 秒内有鼠标活动，且无忙碌工作信号 | 视线跟随、呼吸变化、偶发伸懒腰 |
| `working` | 工作信号 busy，且 60 秒内有鼠标活动 | 专注待机、敲键盘爪子/翻书（按信号类型） |
| `idle` | 60–120 秒无鼠标活动 | 打瞌睡前兆、慢呼吸、看向用户 |
| `away` | > 120 秒无活动或锁屏 | 入睡/背对（沿用现有 sleep/face-away） |

规则：

- 进入 5 秒、退出 15 秒滞回，避免阈值抖动；
- 优先级：剧本 > 语音/聊天 > 等待审批/错误 > 触摸/拖拽 > presence > 环境音 > 睡眠；
- presence 不打断正在播放的动作，只影响 idle 层选哪一个待机变体；
- 勿扰、睡眠、舞台互斥时只更新内部状态，不表演；
- `usePetSleep` / `usePetFaceAway` 不重写；presence 只决定“醒来/转向”的时机是否合适。

## 6. PrivacyGate

新增 `apps/desktop/src/main/pet/pet-privacy.ts`。

```ts
export type PetPrivacyMode = 'off' | 'manual' | 'auto';

export interface PetPrivacyState {
  mode: PetPrivacyMode;
  paused: boolean;
  reason: 'user' | 'lock' | 'suspend' | 'dnd' | 'meeting' | null;
}
```

规则：

1. 默认 `off`；设置页显式开启后才采样；
2. 托盘/右键菜单提供“暂停陪伴信号”，1 秒内停止采样并清空缓冲；
3. 锁屏、休眠、勿扰时段自动暂停；
4. 手动隐私模式：气泡/字幕/TTS/主动说话全部收敛；
5. 密码框自动识别另立 spike（Windows UI Automation / 辅助功能权限），不作为 v5.6 验收门槛；
6. 日志只记录状态切换，不记录样本值；
7. 主进程不直读 settings；沿用 `PetCompanionSettingsStore` 缓存，由桌宠渲染层上报 presence/privacy 状态；
8. 隐私评审清单通过后才允许进入 M2。

## 7. 首启 60 秒

调整 `apps/desktop/src/main/index.ts` 的顺序：

```mermaid
sequenceDiagram
  participant S as 启动画面
  participant M as Electron 主进程
  participant N as Next 本地服务
  participant P as 桌宠窗
  participant W as 主窗/Onboarding
  S->>M: app ready
  M->>N: 启动并等待健康检查
  N-->>M: 200
  M->>P: 首次运行强制 open（内置模型/本地动作）
  M->>W: 创建主窗并打开 onboarding
  P-->>M: pet:first-interaction（首次摸头）
  M-->>W: 本地激活事件（不上传）
```

实现要点：

- `startManagedStack()` 成功后，先 `createAppPetManager` 并 `open()`，再 `createWindow(boot)`；
- `createAppPetManager` 的 `getMainWindow` 在桌宠先开时返回 null，`PetManager` 需容忍 null；
- 首次运行用 `pet-first-run.json`（userData）记录 `openedAt` / `closedByUser`，不新增数据库表；首次自动打开，用户主动关闭后不再自动重开；
- 无 Key/无模型也能渲染：`/pet` 已支持 bridge 缺失时按 query `model` 渲染；补齐“无 preload 时禁用语音/聊天中继”的降级；
- 启动画面在桌宠可见后淡出，不出现“主窗未就绪 → 空白桌宠”；
- 首次摸头写本地计数与 `pet:first-interaction`，作为激活指标；不上传；
- Onboarding 不新增步骤，只在 welcome 步骤加一句“它已经在桌面上了，摸摸看”。

## 8. 工作状态身体化

复用 `apps/web/src/features/pet/use-work-signals.ts` 与 `aggregateWorkSignals`。

| 工作信号 | 桌宠状态 | 建议动作 | 气泡 |
|---|---|---|---|
| busy + 检索/工具 | `WORK_THINKING` | 歪头/转圈/耳朵动 | 保留现有摘要 |
| busy + 生成/写作 | `WORK_WRITING` | 敲键盘爪子/翻书 | 保留现有摘要 |
| 待审批 | `WORK_WAITING` | 举牌/看向用户 | 审批摘要；点击只回主窗 |
| error | `WORK_ERROR` | 炸毛/后退半步 | 错误摘要 |
| success | `WORK_DONE` | 招手/击掌，3 秒后回 idle | 成功摘要（可选） |
| disconnected/idle | 无 | 不表演 | 不显示 |

实现：

- 新增 `apps/web/src/features/pet/stage/use-pet-work-state.ts`，输入 `PetWorkView`，输出行为意图；
- 优先复用现有 behavior id；新增不超过 3 个 L3 行为；
- 审批态点击只 `focusMain(deepLink)`，不自动批准；
- presence 提供身体节奏，work state 提供任务语义，两者不互相覆盖；
- 与 `useWorkAlerts` 的声音/通知解耦：本版只加身体动作，不改提示音策略。

## 9. 舒适控制

- 保留 `petSize: 'sm'|'md'|'lg'`；新增连续 `petScale: 0.6–1.5`（默认 1）与 `petOpacity: 0.2–1`（默认 1）；
- 窗宽高按 9:16 等比调整：`width = round(270 × scale)`，`height = round(480 × scale)`；限制在 162×288 到 405×720；
- 缩放后重新上报 `PetHitProxy`，命中多边形仍按归一化坐标计算；
- 透明度走 `BrowserWindow.setOpacity`；Windows/macOS 生效，Linux 不支持时静默 no-op；
- “安静模式”：手动隐藏气泡/字幕/TTS/主动说话，不隐藏角色；
- 全屏自动隐藏需要前台全屏检测（原生），v5.6 不做，留作 P1；
- 设置持久化在现有 settings JSON，零迁移。

## 10. v5.7：Pet MCP

### 10.1 路由与鉴权

- 新增 `apps/web/src/app/api/public/pet/mcp/route.ts`；
- 不复用 flow 端点密钥；新增独立 `petMcpToken`（随机 32 字节，sha256 存储，创建/轮换时展示一次）；
- 默认关闭；关闭/无 token 返回 404；仅回环 Host；Bearer 校验；限流 60 次/分钟；
- 复用 `packages/core/src/mcp/server/mcp-server-core.ts` 的 `handleMcpMessage`，新增 `createMcpPetContext`；
- `tools/list` 返回 7 个工具；`tools/call` 只接受白名单参数。

### 10.2 工具清单

| 工具 | 参数 | 权限 | 说明 |
|---|---|---|---|
| `pet_status` | 无 | read | 是否打开、当前模型、presence、privacy |
| `pet_list_models` | 无 | read | 内置 + 已导入 VRM 的 id/名称 |
| `pet_switch_model` | `{ modelId }` | write | 白名单校验；复用原位换模型 |
| `pet_play_behavior` | `{ behaviorId, interrupt? }` | write | 只允许内置/已安装 motion-pack 的 id |
| `pet_set_expression` | `{ expression }` | write | 枚举校验 |
| `pet_get_settings` | 无 | read | 只返回视觉/舒适字段 |
| `pet_update_settings` | `{ scale?, opacity?, clickThrough?, quiet? }` | write | **不允许开启 presence/输入采集**；不允许写密钥/路径 |

### 10.3 桌面桥

复用现有本机控制通道，不新开端口：

- `apps/desktop/src/main/computer/control-channel.ts` 增加 `/pet/status`、`/pet/command` 路由；
- `control-bootstrap.ts` 注入 `getPetManager`，实现 handler；
- `packages/core/src/pet/channel-client.ts` 复用 `computer-channel.json` 的发现文件与 token，封装 `PetChannelClient`；
- 控制通道原本就有随机 token + 回环 + 发现文件，MCP 侧不需要再发明一套 IPC；
- 所有写操作写审计（工具名、参数摘要、结果），不记录用户输入内容。

## 11. v5.7：OBS 透明源

- 新增 `apps/web/src/app/pet/obs/page.tsx`（Server Component）：
  - 读取 `?token=&model=`，校验 `petObsToken` 与模型白名单；
  - 无效 token 返回 403；`petObsEnabled=false` 返回 404；
  - 渲染 `PetObsStage`（Client），不挂载 `PetStage` 的命中盒/菜单/气泡/语音。
- `PetObsStage` 只做：
  - `AvatarCanvasRouter` + 透明背景 + 默认待机行为；
  - 拉取 `/api/motion-content`（query token）与模型资源；
  - 30fps 上限、页面隐藏暂停、无麦克风、无 TTS、无 SSE。
- `petObsToken` 与 `petObsEnabled` 存 settings；设置页提供“复制 OBS 地址”“轮换 token”“关闭”；
- OBS token 只授予 `/pet/obs` 页面与 `/api/motion-content` 读取，不授予内部 API；
- URL 形如 `http://127.0.0.1:42337/pet/obs?token=<token>&model=vrm:xuetuan`；
- OBS 默认只显示角色，不显示任何工作/审批/聊天内容，天然规避隐私泄露。

## 12. 兼容与验收

- 零迁移：`LATEST_SCHEMA_VERSION` 保持 60；settings JSON 承载新字段；
- 旧库/旧备份缺省值由 schema 默认值补齐；
- 旧客户端不传 `pet:presence` 时桌宠行为不变；
- 桌面端仍只支持 Windows 10/11 x64；Web 页面跨平台行为不变；
- 验收：
  - `pnpm check` 全绿；
  - 定向单测：presence 状态机、滞回、隐私门、settings schema、命中区缩放；
  - 定向 E2E：首启无 Key、首次摸头、暂停 presence、缩放/透明度持久化；
  - 4h 长跑：CPU/内存无异常增长，帧率档位仍为 60/30/0；
  - 回归：触摸、拖拽、抛掷、坐窗口、右键菜单、聊天中继、语音、剧本、舞台互斥。

## 13. 性能预算

| 项 | 预算 |
|---|---|
| Presence 采样 | 4Hz；CPU < 0.3%；禁用时 0 定时器 |
| 状态变化 IPC | 仅状态切换时发送，不逐样本刷屏 |
| 桌宠帧率 | 保持 60/30/0 三档，不因 presence 升档 |
| 内存 | presence 缓冲 < 1MB；整体增量 < 10MB |
| 缩放/透明度 | 变更时一次窗口调整，不进入每帧路径 |
| MCP（v5.7） | 单次调用 < 50ms；限流 60 次/分钟 |
| OBS（v5.7） | 30fps 上限；页面隐藏暂停 |

## 14. 隐私与安全

| 威胁 | 处理 |
|---|---|
| 原始按键被记录 | 不采集键值；Tier 2 只取计数 |
| 窗口标题/屏幕内容泄露 | 不采集 |
| 缓冲被其他进程读取 | 仅内存、无文件、无日志样本 |
| 用户不知情 | 默认关闭、显式开启、托盘可见状态 |
| 暂停不生效 | 1 秒内停采并清空；单测覆盖 |
| MCP 被滥用 | 独立 token、默认关闭、白名单、限流、审计 |
| OBS token 泄露 | 只读 token、默认关闭、可轮换、仅回环、无敏感 UI |
| 日志泄露 | 只记录状态切换；dev 也不打印样本值 |

## 15. 开放问题

- Tier 1 的 `active` 与 `idle` 阈值是否需要按屏幕尺寸/使用习惯自适应？
- 工作态“思考/写作”能否只靠现有 `WorkSignal` 区分，还是需要新增信号字段？
- 缩放后背景框与木相框的命中区是否需要单独的视觉回归基线？
- 首启强制打开桌宠是否会让老用户觉得被打扰？是否需要“仅首次安装”与“覆盖升级”区分？
- v5.7 的 MCP 工具是否需要 `pet_set_work_state`（外部 Agent 主动上报）？本版不做，待真实需求。
