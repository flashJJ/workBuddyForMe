# 桌宠演进对照：从 v3.0 动作链到 v5.2 分层动效

> 对照对象：[v3.0 版说明](./desktop-pet-implementation.md)（2026-11-15）与 [v5.2 现状](./desktop-pet-implementation-v5.2.md)。
> 本文只讲「改了什么、为什么改」，不重复窗口与渲染的基础知识。

## 1. 先给结论

旧文档不是全错，而是**只覆盖了一半**：

- **仍然有效**：窗口参数、命中与穿透滞回、全局光标轮询、拖拽/抛掷/坐窗口、Live2D 与 VRM 路由、帧率档位、工作信号；
- **已经过时**：动作系统。v3.0 的模型是「InteractionEvent → 动画图 → `ACTION_CHAINS` 工厂 → 控制器方法」，现在多了三层：**数据化动效库、帧内区域所有权、内容快照**；
- **已经删除**：`event.fire` / `chat.request` 两个动作变体（旧文档 7.8 节还写着「不生效，Executor 只打 warning」）；
- **新增但旧文档没有**：`motion-pack` 能力包、`MotionContent` 快照、桌宠壁纸、剧本优先分发、桌宠发起聊天（右键预填草稿）。

## 2. v3.0 的模型与它的三个瓶颈

v3.0 时，一次摸头的链路是：

```text
InteractionEvent
  → buildInteractionGraph(用户覆盖 + 内置图)
  → resolveInteraction() 得到 ActionChainId
  → ActionExecutor.dispatch(chain)
  → 控制器方法（playMotion / setExpression / showSubtitle）
```

这个模型有两个优点：链路短、可配置（用户能改「摸头播哪个动作」）。但它有三个结构性瓶颈。

### 瓶颈一：动作表达被 8 条链锁死

动作内容写在 `ACTION_CHAINS` 工厂里，设置只能把触发键路由到已有链。想加一个「揉眼睛」或「抱臂」，必须改代码、加枚举、重新发版；内容创作者无法参与。

### 瓶颈二：没有「这一帧谁说了算」

动作链是顺序调用控制器方法，谁最后调用谁覆盖。当待机呼吸、视线跟随、手臂 IK、剧本动作同时存在时，冲突只能靠调用顺序碰运气；出了问题也看不到是谁覆盖了谁。

### 瓶颈三：内容与代码耦合

动作、姿势、表情都写在前端源码里。能力包可以装技能、装 MCP，却不能装「一段新动作」；装完也必须重启才能看到。

## 3. 变化 A：把动作变成数据（L1/L2/L3）

**做法**：抽出 `@wbfm/motion` 纯数据包（不依赖 three / pixi），用三层类型描述动作：

| 层 | 类型 | 解决什么 |
|---|---|---|
| L1 | `PoseDefinition` | 命名姿势 + 骨骼掩码，可带自然变体，避免每帧手写骨骼 |
| L2 | `MotionDefinition` | 关键帧 + 缓动 + 时长，替代散落的控制器调用 |
| L3 | `BehaviorDefinition` | `enter/loop/exit` 三阶段 + 优先级 + 打断策略，替代一次性动作链 |

L3 的轨道可以组合 pose、motion、root 位移、表情、视线、morph。`BehaviorRunner` 用单一 `update(dtMs)` 推进，页面隐藏时传 0 即冻结——没有 `setTimeout`，也没有「动画在后台偷偷跑」。

**为什么这样改**：动作从「命令式函数」变成「声明式数据」后，才能被配置、被测试（golden）、被打包（motion-pack）、被非程序员编辑。v4.0 把契约与内置内容正式抽成包，web 只保留运行时。

## 4. 变化 B：帧内区域所有权与冲突台账

**做法**：把身体拆成 6 个区域（spine/head/左右臂/左右腿），每个写者提交 claim：

- `layer`：`base / motion / overlay`；
- `mode`：`override`（竞争 winner）或 `additive`（视线、呼吸等叠加，不参与竞争）；
- `priority`：`base 0 < idle 5 < motion 10 < accent 12 < script 15 < seat 20 = prop 20 < overlay 30`。

`frame/plan.ts` 每帧先决议 winner，同区域同优先级但不同 owner 记冲突；`frame/ledger.ts` 存台账并在开发环境打 `[motion] 区域写者冲突`；`composer.ts` 按骨骼阶段顺序写入。

**为什么这样改**：新增的能力（IK、视线、呼吸、坐姿、道具）本质上都在写同一批骨骼。没有所有权模型，就只能靠「后写覆盖前写」；有了 claim，冲突从「玄学抖动」变成可复现、可观测、可测试的问题。

## 5. 变化 C：内容快照与能力包

**做法**：

- `MotionContent = { version, poses, motions, behaviors }`，一次会话固定一份；
- 默认快照直接引用内置注册表（`version: 'builtin'`），零拷贝、观感不变；
- 已安装的 `motion-pack` 由服务端聚合，经 `/api/motion-content` 下发；失败或超时回退默认内容；
- 安装/停用后**下一次打开舞台或桌宠**生效，不在演出中途换库。

**为什么这样改**：内容与代码解耦后，必须解决「什么时候加载、加载失败怎么办、演出中途内容变了怎么办」。会话级快照是最小代价的答案：可缓存、可回退、可解释（调试时能看到 version）。

注意：设置页仍然只能「换路由」，不能定义新动作；新增内容走能力包，不走设置。

## 6. 变化 D：入口收口（v4.14 → v4.15）

v4.14 在盘点时发现两个动作变体根本不可达：

- `event.fire` / `chat.request` 只存在于类型联合里，8 条动作链没有任何一条包含它们；
- 配置校验只允许引用内置链，用户无法自定义动作内容；
- 执行器对这两个动作只打 `console.warn`，而 `controllerRef` 为空时整体早退，连带字幕也被跳过。

v4.14 的方案 A3 决定**删除而不是实现**：动作链是「用户可配置的表达」，这两个动作既没有入口也没有参数来源；先铺 IPC 只会扩大死代码面。事件能力已经由主窗 `EventDirector` 的触发器、试演菜单和桌宠剧本导演覆盖，不需要第三个入口。

v4.15 落地：

- 删除两个动作变体、执行器分支与录制器分支；
- 把空 controller 早退下移到仅 controller 类动作，`subtitle.*` 不再受模型加载影响；
- 桌宠发起聊天改走右键菜单：只传语义键 `greet|comfort|play`，主窗预填草稿并聚焦，**不自动发送**。

**为什么聊天不能直接发**：桌宠本地执行会绕过主窗的 CONV 锁、勿扰、冷却与每日上限；自动发送还等于替用户说话、消耗 token。预填草稿既保留主动性，又把最终决定权留给用户。

## 7. 变化 E：剧本优先，动作链兜底

v3.0 引入剧本后，分发顺序改成：

```text
script.playEvent(event, ctx)
  → true：剧本接管（场景/Utility/门控）
  → false：resolveInteraction(...) → ActionExecutor.dispatch(chain)
  → 无论哪条：TriggerBus.emit(event)
```

**为什么保留旧链**：剧本只覆盖 VRM、且普通触发受构建期开关控制；Live2D、内置动作与用户覆盖仍然依赖动作链。两层并存比一次性替换风险低，也让旧配置继续生效。

## 8. 哪些没有变

- 主进程窗口与手势：`pet-window / pet-penetration / pet-hover-poller / pet-drag-controller / pet-throw-controller / pet-throw-physics` 文件仍在，逻辑没有换模型；
- 渲染库：`pixi.js` 6.5 + `pixi-live2d-display` 0.4.0，`three` 0.186 + `three-vrm` 3.5.5，与旧文档第 2 节一致；
- 命中代理、睡眠/背对/低语/视线/提起、工作信号与气泡、帧率档位；
- 设置只能换路由，不能造动作内容；
- 桌宠窗仍是瘦终端，不直接发聊天请求。

## 9. 概念对照表

| v3.0 概念 | v5.2 对应 | 关系 |
|---|---|---|
| `ACTION_CHAINS` 工厂 | `Pose / Motion / Behavior` 数据 + `BehaviorRunner` | 旧链保留为兜底，新动作走数据 |
| 控制器方法直写骨骼 | `Composer` + `frame/plan` + `ledger` | 写入前先决议所有权 |
| 硬编码动作库 | `MotionContent` + `motion-pack` | 内容可安装、可快照、可回退 |
| 手臂直接摆骨骼 | `arms/intents` + `arms/solver` + `ik/` | 从「摆角度」改为「给目标」 |
| `event.fire` / `chat.request` | 已删除；聊天走右键预填 | 消除不可达死代码 |
| 剧本 / 动作链二选一（隐式） | `playEvent` 优先、失败回退 | 显式顺序与兜底 |

## 10. 时间线（有代码或文档证据）

| 版本 | 与桌宠相关的改动 | 证据 |
|---|---|---|
| v2.2 | 动作段 A/B/C、状态驱动待机、拖拽物理、交互动画图 | 旧文档第 5、7 节 |
| v2.3 | 用户覆盖条目与停用列表 | `settings.interactionGraphOverrides` |
| v2.7 | 工作信号、桌宠工作态与气泡 | `features/pet/pet-work-bubble.tsx`（2026-10-29） |
| v3.0 | 剧本引擎、Utility 决策、小剧场 | `avatar/script/`、`/stage?stage=play` |
| v3.1 | `MotionContent` 快照（内容注入） | `packages/motion/src/content.ts` 注释 |
| v4.0 | 抽出 `@wbfm/motion` 包、`motion-pack`、内容菜单 | `packages/motion/`、`use-motion-content.ts`、`pet-motion-menu.tsx` |
| v4.4 | 桌宠窗独立壁纸（三处独立配置） | `features/background/pet-background.tsx` |
| v4.14 | 发现 `event.fire` / `chat.request` 不可达，定删除与右键聊天方案 | [v4.14 spec](../plan/v4.14/spec.md) |
| v4.15 | 删除两个动作、修复字幕早退、桌宠发起聊天、视觉巡检 L1 | [v4.15 spec](../plan/v4.15/spec.md) |
| v5.0–v5.2 | 可靠性、文件边界、工具宿主沙箱，不改变桌宠动效链路 | [v5.2 任务](../plan/v5.2/tasks.md) |

> 分层动效库的代码提交集中在 2026-11-13（`feat(animation): 扩展 L1-L3 动效库、约束 IK 与分层行为`），v4.0 再把契约抽成独立包。因此旧文档写于 v3.0，但动作系统的「换血」发生在 v3.0 之后。

## 11. 旧文档怎么读

- **可以继续读**：第 1–6 节（代码地图、依赖、窗口、命中、拖拽、渲染）、第 11 节（安全边界）、12.1–12.2（DevTools 与日志）。
- **需要对照新文档**：第 7 节（行为配置）、第 8 节（调用链）、第 9 节（状态型行为）、第 10 节（扩展实战里的「新增动作要改 `ACTION_CHAINS`」已不再唯一）。
- **已经失效**：7.8 节的 `event.fire` / `chat.request` 行、13.1 节「event.fire 没反应」的坑、任何「动作内容只能写进 `ACTION_CHAINS`」的绝对表述。

读完两份文档后，判断一个桌宠问题该看哪里：

| 现象 | 先看 |
|---|---|
| 点不到、穿不透、拖不动 | 主进程 `pet/*` |
| 动作打架、抖动、被覆盖 | `animation/frame/` 的台账与冲突 |
| 新装的动作没出现 | `/api/motion-content` 与 `MotionContent.version` |
| 剧本不触发、主动播放不出现 | `script/director`、`use-proactive-playback` |
| 右键「聊两句」没反应 | `pet-menu` → preload → `chat-page` 预填链路 |
