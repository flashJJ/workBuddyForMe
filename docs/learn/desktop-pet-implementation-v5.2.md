# 桌宠实现（v5.2 现状）：窗口、渲染、动效分层与内容快照

> 本文对应当前代码（v5.2.0，2026-11-25）。旧版说明见 [v3.0 快照](./desktop-pet-implementation.md)；两版差异与改造原因见 [演进对照](./desktop-pet-evolution-v3.0-to-v5.2.md)。

## 1. 一页总览

桌宠仍然是「壳 + 瘦终端 + 动效运行时」三层，但动效层已经从「动作链函数」换成了**数据驱动的分层动效库**：

```mermaid
flowchart TB
  A[主进程 pet/*<br/>透明窗·命中·拖拽·抛掷·菜单] -->|IPC| B[/pet 页面/]
  B --> C[PetStage]
  C --> D[事件分发<br/>InteractionEvent]
  D -->|有剧本场景| E[ScriptDirector<br/>场景/Utility]
  D -->|无场景| F[InteractionGraph + ActionExecutor<br/>8 条内置动作链]
  E --> G[BehaviorRunner<br/>enter/loop/exit]
  F --> H[控制器方法]
  G --> I[Composer<br/>帧合成]
  I --> J[Frame Plan/Ledger<br/>区域所有权]
  J --> K[VRM Adapter<br/>骨架/IK/morph]
  H --> L[Live2D / VRM 控制器]
  C --> M[MotionContent 快照<br/>默认内容 + motion-pack]
  M --> G
  C --> N[PetBackground / PetFrameOverlay<br/>v4.4 壁纸]
```

关键变化：

- **动作是数据**：`PoseDefinition`（L1 静态姿势）/ `MotionDefinition`（L2 关键帧）/ `BehaviorDefinition`（L3 阶段化行为），定义在 `@wbfm/motion`，web 只负责运行时；
- **帧内分权**：`composer` 按区域写骨骼，`frame/plan + ledger` 决定谁拥有哪个身体区域、冲突记谁；
- **内容快照**：一次会话固定一份 `MotionContent`，由默认内容 + 已安装 `motion-pack` 聚合，经 `/api/motion-content` 下发；
- **剧本优先**：有剧本场景时走 `ScriptDirector`，没有才回退到旧的 `InteractionGraph → ActionExecutor`。

## 2. 代码地图

### 主进程（桌面壳）

```text
apps/desktop/src/main/pet/
  pet-bootstrap.ts          # 启动时创建 PetManager + 注册 IPC
  pet-manager.ts            # 窗口/菜单/状态总控
  pet-window.ts             # 透明置顶窗、多显示器定位、命中判定
  pet-penetration.ts        # 鼠标穿透开关与滞回
  pet-hover-poller.ts       # 全局光标轮询（Windows mousemove 不可信）
  pet-drag-controller.ts    # 拖拽判定与窗口移动
  pet-throw-controller.ts   # 松手滑行/抛掷
  pet-throw-physics.ts      # 速度、摩擦、边界
  pet-menu.ts               # 右键菜单（含「聊两句」）
  pet-state.ts              # 位置、显示状态持久化
  pet-ipc.ts                # 渲染层通道
```

### 渲染层（瘦终端）

```text
apps/web/src/app/pet/page.tsx          # /pet 独立路由，无侧栏、透明底
apps/web/src/features/pet/
  pet-stage.tsx                        # 舞台合成与事件分发
  pet-hit-regions.tsx                  # 头/身命中盒
  pet-bridge.ts                        # 桥访问与命中纯函数
  pet-subtitle.tsx / pet-work-bubble.tsx
  use-chat-pet-relay.ts                # 主窗 ↔ 桌宠中继
  use-pet-bridge.ts / use-pet-voice-relay.ts / use-pet-signal-relay.ts
  use-work-signals.ts / use-work-alerts.ts / work-sounds.ts
  motion/pet-motion-menu.tsx           # 动效内容菜单
  stage/hit-proxy.ts                   # 模型轮廓 → 命中多边形
  stage/use-pet-sleep.ts / use-pet-face-away.ts / use-pet-ambient-talk.ts
  stage/use-pet-pointer-gaze.ts / use-pet-raised.ts / use-pet-frame-mode.ts
  stage/settings/use-pet-background-hit.ts
```

### 动效库与运行时

```text
packages/motion/src/                   # v4.0 抽出的纯数据包（不依赖 three）
  contracts.ts                         # Pose / Motion / Behavior / Track / Mask
  poses/ motions/ behaviors/           # 内置内容（纯数据）
  content.ts                           # MotionContent + DEFAULT_MOTION_CONTENT
  pack.ts                              # motion-pack 载荷 schema
  index.ts                             # 稳定公开入口

apps/web/src/features/avatar/animation/
  contracts.ts                         # 重导出 @wbfm/motion/contracts
  behavior.ts                          # BehaviorLibrary / BehaviorRunner
  composer.ts                          # 轨道 → 骨骼合成
  frame/{regions,plan,ownership,ledger}.ts
  arms/{intents,motion-intent,pose-intents,solver}.ts
  ik/ morph/ seating/ liveliness/ variants/ constraints/
  motion.ts pose.ts binding.ts look.ts mask.ts skeleton.ts math.ts
  adapters/                            # VRM 骨架/动作/morph/IK/root
  content/use-motion-content.ts        # 快照拉取与回退
  observability.ts                     # 行为调试快照
  __tests__/                           # golden、frame、arms、ik、liveliness…
```

### 共享契约

```text
packages/shared/src/
  pet.ts                               # 桌宠 IPC 契约、命中多边形、chat 请求语义键
  schemas/interaction/
    interaction-events.ts              # InteractionEvent / 触发键
    interaction-graph.ts               # 动画图条目与匹配
    interaction-chains.ts              # 8 条内置动作链目录
    interaction-actions.ts             # ActionChain 动作联合类型
    interaction-resolvers.ts           # 勿扰/冷却/关系/情绪解析
    interaction-hitbox.ts / pet-lines.ts
```

## 3. 窗口、命中与手势（与 v3.0 一致）

- 窗口参数在 [pet-window.ts](../../apps/desktop/src/main/pet/pet-window.ts)：`transparent`、`frame: false`、`alwaysOnTop('screen-saver')`、`skipTaskbar`、固定尺寸、关闭后台节流；创建时按多显示器与上次位置定位。
- 穿透判定分三层：渲染层上报模型轮廓（`stage/hit-proxy.ts`）→ 主进程全局光标轮询（`pet-hover-poller.ts`）→ `pet-penetration.ts` 做带滞回的 `setIgnoreMouseEvents`。轮询而不是监听 mousemove，是因为 Windows 下穿透转发 mousemove 不可靠。
- 拖拽：超过阈值才算真拖动，按全局光标移动窗口；松手交给 `pet-throw-controller` + `pet-throw-physics`，速度钳制后滑行，遇到边界停住；「坐窗口」由主进程和 `seating/` 的坐姿锚点共同完成。
- 身体区域可拖，头部区域区分单击/双击/右键/长按；这些命中定义在 `pet-hit-regions.tsx` 与 `interaction-hitbox.ts`。

## 4. 渲染与背景

- 路由：[avatar-canvas-router.tsx](../../apps/web/src/features/avatar/ui/avatar-canvas-router.tsx) 按模型 id 选后端。
- Live2D：`pixi.js` 6.5 + `pixi-live2d-display` 0.4.0，核心在 `live2d/`（`live2d-controller.ts`、`live2d-idle-scheduler.ts`、`live2d-microdynamics.ts`）。
- VRM：`three` 0.186 + `@pixiv/three-vrm` 3.5.5，画布与控制器在 `vrm/`，动作池与混合在 `vrm-motion-loader.ts` / `vrm-motion-mixer.ts`，新动画适配器在 `animation/adapters/`。
- 帧率：`stage/use-pet-frame-mode.ts` 三档——交互 60fps、空闲 30fps、页面隐藏 0fps；`BehaviorRunner.update(dt)` 在 0fps 时冻结，不依赖 `setTimeout`。
- 背景（v4.4）：`PetBackground` 与 `PetFrameOverlay` 来自 `features/background`，桌宠作用域有独立内置壁纸（`wallpaper.pet.*`），与主窗、舞台三处独立配置；命中盒会随背景框调整（`use-pet-background-hit.ts`）。

## 5. 动效分层：L1 / L2 / L3

定义在 [packages/motion/src/contracts.ts](../../packages/motion/src/contracts.ts)：

| 层 | 类型 | 表达 | 例子 |
|---|---|---|---|
| L1 | `PoseDefinition` | 命名静态姿势：骨骼掩码 + 相对绑定姿态旋转 + 可选变体 | `HEAD_TILT_LEFT`、`WAVE_RAISED` |
| L2 | `MotionDefinition` | 有时长的关键帧：`durationMs` + `keys[{at,pose,easing}]` + loop | `NOD`、`WAVE`、`SHAKE` |
| L3 | `BehaviorDefinition` | 阶段化组合：`priority` + `interrupt` + `enter/loop/exit` 三阶段轨道 | `IDLE`、`SLEEP`、`LIFTED`、`HEAD_PAT` |

L3 的轨道（`TrackDefinition`）可以挂：

- `pose` / `motion`：姿势或动作，带掩码、权重、淡入、相位偏移；
- `root`：整体位移（走路/滑行）；
- `expression` / `look`：表情标签与视线目标；
- `morph`：语义通道 → 目标权重（多轨道同通道取最大）。

行为优先级 `0..3`（越小越高），同级不抢占、进队列；`interrupt: 'all' | 'never'` 决定能否打断当前行为。`BehaviorRunner` 用单一 `update(dtMs)` 推进 enter → loop → exit，默认 120ms 淡入淡出，只产出「当前阶段 + 轨道数据」，**不直接写骨骼**——写骨骼是 composer 的事。

内置内容全部是纯数据：`poses/`、`motions/`、`behaviors/` 只引用契约类型与 id，不持运行时状态；`POSES / MOTIONS / BEHAVIORS` 由包入口统一导出。

## 6. 帧合成与区域所有权

多个子系统会同时想写身体：待机、行为、剧本、视线、呼吸、IK、坐姿。v3.0 的 `ActionChain` 只是顺序调用控制器方法，没有「这一帧谁说了算」的概念；现在的做法是先决议、再写入：

1. **区域**：`spine / head / leftArm / rightArm / leftLeg / rightLeg`（`frame/regions.ts`）；
2. **优先级**：`base 0 < idle 5 < motion 10 < accent 12 < script 15 < seat 20 = prop 20 < overlay 30`；
3. **模式**：`override` 参与 winner 竞争；`additive`（视线、呼吸等）不参与、也不会被拒绝；
4. **冲突**：同区域、同优先级、不同 owner → winner 保留，其余进 `losers`，开发环境打 `[motion] 区域写者冲突`；
5. **台账**：`frame/ledger.ts` 每帧记录每个区域的全部 claim 与冲突数，`observability.ts` 可导出调试快照。

`frame/ownership.ts` 固定了骨骼阶段顺序（root → legs → spine → head → arms → hands → fingers），`composer.ts` 按阶段与优先级写骨架。这样「待机摆动 + 视线 + IK + 呼吸」可以叠加，而剧本/坐姿/道具能明确接管。

`arms/` 把手臂动作从「直接写骨骼」改成「意图向量」：`intents.ts` 声明大臂/前臂/掌心法线目标，`solver.ts` 统一算 `aimBone` 与腕 roll；`ik/` 提供两骨 IK，`morph/` 负责表情通道，`seating/` 管坐面参数，`liveliness/` 在动画与 IK 之后叠加呼吸/不对称/微扰（并撤销上一帧增量避免漂移），`variants/` 按 hold 周期轮换姿势变体。约束校验（`constraints/` 的 `JOINT_LIMITS`、`validatePose`）在内容侧兜底。

## 7. 内容快照与能力包（v3.1 / v4.0）

- `MotionContent = { version, poses, motions, behaviors }`；默认快照 `version: 'builtin'` 直接引用内置注册表，不拷贝。
- 运行时通过 [use-motion-content.ts](../../apps/web/src/features/avatar/animation/content/use-motion-content.ts) 请求 `/api/motion-content`，把默认内容与已安装 `motion-pack` 聚合；失败或超时回退默认内容。
- 「一次会话固定一份」：安装/停用能力包后，下一次打开舞台或桌宠生效，不在演出中途换库。
- `packages/motion/src/pack.ts` 定义 `motion-pack` 载荷（behavior / motion / pose 三类），沿用能力包的 ZIP、签名、升级与回滚。
- 入口：`features/pet/motion/pet-motion-menu.tsx`（桌宠右键）与共享的 `motion-content-menu.tsx`，按 behavior / motion / pose 分类，选中后调用 `playBehaviorNow / playScriptMotion / playPose`。

## 8. 事件入口与分发

桌宠窗只负责「感知 + 表演」，不发起聊天。事件来源：

- 触摸（头/身，单击/双击/长按/右键）、拖拽/抛掷、提起；
- 主窗中继的非触摸事件（感知、系统信号、关系变化）；
- 工作信号 SSE（独立于主窗页面）；
- 语音/聊天表演中继。

分发顺序在 [pet-stage.tsx](../../apps/web/src/features/pet/pet-stage.tsx) 的 `resolveAndDispatch`：

1. 记录冷却时间戳（按 `region::gesture`，双击不被单击冷却吃掉）；
2. 组装上下文：小时、关系等级、心情、勿扰（默认 23:00–06:00）、台词开关、是否忙/睡/背对；
3. **先问剧本**：`script.playEvent(event, ctx)` 返回 `true` 就结束（剧本自己扛门控）；
4. 返回 `false` 才走旧链：`resolveInteraction(event, ctx, interactionGraph)` 得到 `ActionChainId`，交给 `ActionExecutor.dispatch(chain)`；
5. 无论走哪条，最后都 `TriggerBus.emit(event)` 供观测与扩展。

`interactionGraph` 由「用户覆盖条目（排前）+ 内置图（剔除被停用条目）」组成（v2.3），所以设置页仍然只能换路由、不能凭空造动作内容。

v4.15 之后，`event.fire` / `chat.request` 两个动作变体已从类型、目录与执行器中删除；执行器的空 controller 早退也下移到仅 controller 类动作，`subtitle.*` 在模型未加载时仍能出字幕。

## 9. 剧本、主动播放与陪伴

- `useScriptDirector`（仅 VRM）：内置场戏随时可播，普通触发是否交给剧本由构建期开关 `PET_SCRIPT_ENABLED` 决定；场景来源包括内置、生成与 `scene-pack`。
- 剧本数据结构与导演：`avatar/script/director.ts`、`scenes/`（touch / ambient / moments）、`timeline.ts`；`utility/` 负责打分与选择。
- 主动播放（v3.0）：`script/generation/` 负责服务端生成、调度与决策；`use-proactive-playback.ts` 在「语音空闲 + 非勿扰 + 有预算」时挑一个未播场景交给导演，失败不影响当前表演。
- 陪伴入口：`usePetCompanion` 管首次见面问候与右键快捷动作；`avatar/reunion/` 处理久别迎接；`avatar/expression/` 订阅情绪状态驱动表情。
- 桌宠发起聊天（v4.15）：右键「聊两句」→ 主进程 `focusMain('/chat')` + 发送语义键 `greet|comfort|play` → 主窗只预填草稿并聚焦，**不自动发送**；IPC 只传白名单键，避免注入与超长载荷。

## 10. 中继、工作信号与音效

- 聊天空中继：`use-chat-pet-relay.ts` 把主窗的语音帧、情绪、关系等级、主动内容转到桌宠；桌宠窗无聊天请求。
- 工作信号：`use-work-signals.ts` 订阅 SSE，`aggregateWorkSignals` 压成 idle / busy / success / error / disconnected；气泡显示由 `workBubbleMode`（auto/always/hidden）决定，提示音由 `work-sounds.ts` 用独立 `AudioContext` 合成——**不经过主窗的 AudioDirector**。
- 语音：`use-pet-voice-relay.ts` 负责朗读状态与口型/表情联动。

## 11. 调试与测试

- 行为调试：`animation/observability.ts` 的 `getBehaviorDebug()` 导出当前行为、阶段、轨道与切换记录；剧本调试面板在 `avatar/script/devtools/script-debug-panel.tsx`。
- 冲突排查：开发环境看 `[motion] 区域写者冲突`，或直接读 `FrameLedgerSnapshot`。
- 内容排查：`/api/motion-content` 返回的 `version` 能确认当前会话拿的是哪份快照。
- 单测/golden：`animation/__tests__/` 覆盖 composer、frame 决议、ownership、arms、IK、morph、liveliness、seating、variants 与 golden（16 项零差异）；主进程侧有 `pet-window / pet-penetration / pet-hover-poller / pet-drag-controller / pet-throw-controller / pet-state / pet-manager` 单测。
- 视觉巡检 L1（v4.15）只覆盖稳定 2D 面（设置页、记忆面板、上下文洞察），**明确排除 WebGL/VRM/Live2D、透明桌宠窗与会议舞台**；桌宠视觉回归仍需人工。

## 12. 边界与已知限制

- 桌宠窗是瘦终端：不加载数据库、不直接发聊天请求，所有状态经主进程 IPC 或 HTTP 中继。
- Live2D 能力弱于 VRM：没有骨架 IK/行为分层，剧本与大部分新动效只在 VRM 上生效（`isVrmAvatarId` 判断）。
- 视觉巡检不覆盖桌宠窗，改样式后需要人工看真机。
- 动作内容仍然只能来自内置数据或 `motion-pack`，设置页不能定义新动作。
- 帧率档位与 `BehaviorRunner` 的 0fps 冻结是性能保证；新增动画必须走 `update(dt)`，不要自己起定时器。

## 附录：常量速查

| 常量 | 值 | 位置 |
|---|---|---|
| 行为优先级 | `0..3`（越小越高） | `packages/motion/src/contracts.ts` |
| 行为阶段 | `enter / loop / exit` | 同上 |
| 默认淡入淡出 | 120ms | `animation/behavior.ts` |
| 帧区域 | spine/head/leftArm/rightArm/leftLeg/rightLeg | `animation/frame/regions.ts` |
| 区域优先级 | base 0 / idle 5 / motion 10 / accent 12 / script 15 / seat 20 / prop 20 / overlay 30 | 同上 |
| 内置动作链 | 8 条 | `packages/shared/src/schemas/interaction/interaction-chains.ts` |
| 帧率档位 | 交互 60 / 空闲 30 / 隐藏 0 | `features/pet/stage/use-pet-frame-mode.ts` |
| 勿扰默认 | 23:00–06:00 | `packages/shared/src/constants` |
| 聊天语义键 | `greet / comfort / play` | `packages/shared/src/pet.ts` |
