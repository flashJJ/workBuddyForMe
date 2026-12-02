# v6.4 她能单独住一间：桌宠私聊独立窗与多出口语音

> 状态：✅ 已发布 v6.4.0（2026-12-03；M0 契约、M1 独立私聊窗、M2 语音仲裁、M3 跨窗同步、M4 场戏与字幕、M5 验收与发布）
> 主题一句话：把 v6.3 的「私聊」从主窗紧凑模式搬进真正独立的小窗，让工作台与她的悄悄话互不打断；同时补齐场戏执行与字幕播放对齐。
> 前置：v6.3.0 已发布（tag `v6.3.0`）；私聊会话 `kind='pet'`、表演指令通道、能力清单与导演台均已落地。
> 契约：[contracts.md](./contracts.md)（M0 冻结窗口 query、语音出口、跨窗广播与场戏执行）。

## 1. 版本主题与目标

v6.3 把「和她说话」拆成了独立通道，但入口仍复用主窗：双击桌宠只是把主窗导航到 `/chat?pet=1`，工作台当前会话会被切走。M4 的取舍写在规格里——主窗是唯一 SSE 订阅者与唯一音频出口，新开窗口会重复 TTS/麦克风与字幕中继。v6.4 要还这笔账。

目标：

1. **真正的小窗**：双击桌宠 / 右键「聊两句」打开独立私聊窗，主窗停留在当前工作会话，不跳转、不刷新。
2. **并行不打架**：工作台与私聊可同时使用；同一时刻只有一个窗口拥有音频出口与麦克风，切换时旧窗口立即静音/释放。
3. **同一条她**：私聊仍是同一条 `kind='pet'` 会话，两个窗口的消息、标题、关系与记忆一致；不新增第二套会话模型。
4. **契约一致**：能力清单里列出的场戏（`scene`）可以真正执行，不再统一回 `unsupported_avatar`。
5. **字幕跟着声音走**：气泡按音频播放进度上屏，而不是按 TTS 合成完成的瞬间；批量回复不再出现「气泡来不及逐句绘制」。

成功指标（可验收）：

| 指标 | 目标 |
|---|---|
| 打开时延 | 双击桌宠到私聊窗可输入 ≤ 1.5s（dev 冷启除外） |
| 工作台不打断 | 打开/关闭私聊窗后主窗 URL、当前会话、输入草稿不变 |
| 窗口可操作性 | frameless 窗可拖拽、可缩放、可关闭；关闭/最小化/回到工作台均可用键盘到达 |
| 音频互斥 | 两窗同时有语音时，任一时刻只有一个 AudioContext 出声；切换后旧窗 ≤ 300ms 静音 |
| 消息一致 | 私聊窗发送后，主窗若也打开同一私聊会话，10s 内看到同一条消息（或聚焦即刷新） |
| 场景执行 | `pet_perform(sceneId)` 返回 `completed` 或明确原因；清单内场戏 100% 可执行 |
| 字幕对齐 | 50 条逐轮语音抽样气泡与音频起点一致；批量 5 句回复至少逐句可见 |
| 性能 | 新增一个渲染进程后，主窗 JS heap 不高于 v6.3 基线 1.2 倍；桌宠窗 canvas 数不变 |

## 2. 现状与痛点

### 2.1 已具备（可直接复用）

| 层 | 现状 | 位置 |
|---|---|---|
| 私聊会话 | `kind='pet'` 幂等创建、工作台过滤、独立提示词与 6 工具 | `apps/web/src/features/chat/page/use-pet-chat-room.ts`、`packages/core/src/chat/context/pet-chat.ts` |
| 私聊 UI | `/chat?pet=1` 紧凑布局、隐藏侧栏/导航/阶段条 | `apps/web/src/features/chat/page/chat-page.tsx` |
| 语音与字幕 | SSE `voice_audio`、单播放队列、桌宠 IPC 中继、字幕优先级 | `apps/web/src/features/voice/audio-playback-queue.ts`、`apps/web/src/features/pet/use-pet-voice-relay.ts` |
| 桌宠窗 | 单窗生命周期、拖拽/悬停、菜单、表演指令中继 | `apps/desktop/src/main/pet/pet-manager.ts` |
| 表演执行 | `say/expression/motion/pose/prop/move/camera/lighting/sequence` | `apps/web/src/features/pet/stage/directive/execute.ts` |
| 场景契约 | `Scene`/`Beat`/`Cue` 与内置样例、舞台渲染 | `packages/shared/src/schemas/script/*` |

### 2.2 断点

1. **私聊不是窗**：M4 用主窗紧凑模式交付，README 的「小窗」承诺未兑现；双击会切走工作台当前会话。
2. **单出口假设**：主窗是唯一 SSE 订阅者与音频出口，`useChatPetRelay` 也只在主窗挂载；新窗口直接复制会双重 TTS、双重字幕、抢麦克风。
3. **场戏不可执行**：能力清单包含 `scenes[]`，但执行器对 `scene` 统一拒绝；智能体查得到、演不了，是契约不一致。
4. **字幕时序**：字幕在中继收到合成帧时立即下发，而音频在播放队列里排队；M5 语音抽样中一次性 5 句回复的 TTS 帧在末尾数百毫秒集中涌出，气泡可能逐句闪失。
5. **窗口生命周期空白**：没有私聊窗的位置/尺寸记忆、关闭语义、主窗关闭时的级联处理、托盘入口。

## 3. 功能清单

### P0（本版必做）

#### P0-1 独立私聊窗

- 新增 `PetChatWindowManager`：创建/复用/关闭独立 `BrowserWindow`，加载 `/chat?pet=1&host=pet-window`；
- 窗口规格：**frameless 自绘**、约 420×640、可缩放、默认不置顶、透明外框 + 不透明卡片；
- 自绘标题栏：`-webkit-app-region: drag` 拖拽区、标题「和她说」、回到工作台、最小化、关闭；按钮区 `no-drag`；
- 窗口圆角与阴影由 CSS 绘制；不做亚克力/模糊，避免透明窗在不同显卡上的性能与兼容问题；
- 边缘缩放使用 Electron frameless 的 `resizable` 能力；高 DPI 下按工作区像素夹取；
- 首次出现在桌宠右侧，越界自动回收到工作区；
- 记住位置/尺寸/最大化状态（桌面 userData JSON，不进数据库）；
- 入口改为打开私聊窗：双击桌宠、右键「聊两句」、命令面板「和她说」；
- 关闭语义：关窗只关闭私聊窗，不退出应用、不关闭桌宠；主窗关闭时级联关闭；
- 回退：窗口创建失败（浏览器调试、权限异常）时退回 v6.3 的 `/chat?pet=1` 主窗模式；
- 主窗不导航、不重置当前会话与草稿。

#### P0-2 多出口语音仲裁

- 主进程新增 `VoiceOutletBroker`：
  - 通道：`voice:claim`（窗口请求成为出口）、`voice:release`、`voice:owner`（主进程广播当前 owner）；
  - 规则：同一时刻只有一个 owner；新 owner 生效时向旧 owner 发 `revoked`，旧窗口取消播放、停止 ASR、释放麦克风；
  - 默认 owner：主窗；私聊窗发送消息或聚焦语音输入时 claim；
  - 窗口关闭/崩溃自动 release；
- 渲染层 `useVoicePlayback` 只允许 owner 出声；非 owner 继续接收文本/消息，但丢弃音频帧，避免双声；
- 桌宠字幕中继增加 sender 校验：只有 owner 窗口的 `relayPerformance` 被接受，避免两窗抢气泡；
- 主窗 handsfree 与私聊窗语音输入共用仲裁：非 owner 立即停止采集。

#### P0-3 跨窗会话同步

- 两个窗口共用同一条 `kind='pet'` 会话；创建仍幂等；
- 新增 `BroadcastChannel('wbfm-chat')`：消息完成、会话标题/时间更新、停止生成时广播 `{conversationId, kind}`；
- 另一窗口收到后只对当前会话做消息/会话列表失效重取，不重复发起请求；
- 窗口聚焦时兜底刷新一次，防止广播丢失；
- 不新增数据库表、不升备份 schema。

#### P0-4 主窗与私聊窗的边界

- 私聊窗隐藏工作台专属控件（助手切换、分享、搜索、任务模式、阶段条、召回条），保留语音、停止、重试；
- 顶栏「回到工作台」聚焦主窗，不关闭私聊窗；
- 主窗不再显示「私聊模式」入口状态；工作台侧栏继续过滤 `kind='pet'`；
- 两个窗口都能接收桌宠表演回执，但只有发起指令的窗口展示结果。

### P1（争取）

#### P1-1 私聊窗语音输入

- 把 handsfree ASR 接入私聊窗；与主窗共用 `VoiceOutletBroker` 的麦克风租约；
- 私聊窗获得麦克风时主窗暂停采集并在恢复时重新校准 VAD；
- 若仲裁复杂度超预期，降级为「私聊窗只支持文本 + TTS」，ASR 留 v6.5（需在 M1 结束前决定）。

#### P1-2 场戏执行

- `pet:directive` 执行器支持 `scene`：把 `Scene.beats` 的 cue 转换为现有动作指令序列，按 `at` 排程；
- 只执行与当前桌宠 `actor` 绑定的 cue；`look/gesture/behavior/sound/branch` 与多席 cue 记录 `skippedKinds/skippedActors`，不静默跳过；
- 过滤后没有任何可执行 cue 才返回 `unsupported_avatar`；内联 `beats` 仍回 `unsupported_avatar`（`inline-scene-unsupported`）；
- 单次执行 ≤30s；超长场戏截断并回执 `budget_exceeded`；
- 能力清单中的 `scenes[]` 与执行器保持一致，补一致性测试。

#### P1-3 字幕按播放进度上屏

- `AudioPlaybackQueue` 增加「帧开始播放」回调；桌宠字幕中继从 `onAudio` 移到该回调；
- 纯静音帧（`audio=null`）不上屏；同一句碎片仍先拼接再下发；
- 50 条逐轮语音抽样 + 5 句批量回复抽样，气泡与音频起点对齐。

### P2（留白）

- 「允许她自由表演」开关与打扰率统计面板；
- 私聊窗置顶/贴边/多显示器位置策略；
- 私聊窗内嵌桌宠形象（会新增一份 VRM 渲染，本版不做）；
- 多角色跨席编排、表演录制导出。

## 4. 架构影响

```mermaid
flowchart LR
  Main[主窗工作台] -->|voice:claim / release| Broker[主进程 VoiceOutletBroker]
  PetChat[私聊窗] -->|voice:claim / release| Broker
  Broker -->|owner 广播 / revoked| Main
  Broker -->|owner 广播 / revoked| PetChat
  PetChat -->|SSE + 本地 TTS| PetChat
  PetChat -->|relayPerformance| PetWin[桌宠形象窗]
  Main -->|relayPerformance| PetWin
  PetChat <-->|BroadcastChannel| Main
```

| 包 | 改动 |
|---|---|
| `apps/desktop` | 新增 `pet-chat-window/` 窗口管理器与 `voice-outlet/` 仲裁；preload 增加 claim/release/owner 通道；`relayPerformance` 与 `pet:directive` 的 sender 校验从「仅主窗」扩展为「主窗 + 已注册私聊窗」，并按 owner 过滤 |
| `apps/web` | `chat-page` 支持 `host=pet-window`；新增 `use-pet-chat-window`、`use-voice-outlet`、跨窗广播；字幕中继改播放驱动；`execute.ts` 支持 `scene` |
| `packages/shared` | 新增语音出口通道常量与消息类型、私聊窗 query 契约、场景执行错误码；沿用现有 `PetPerformanceReceipt` |
| `packages/core` | 不改会话/记忆逻辑；如场景转换需要纯函数，放 shared 或 web 子域 |
| 数据库 | **无迁移**；`kind` 已由 v067 提供；窗口位置存桌面 userData |
| 备份 | 不变（schema 10） |

## 5. 里程碑拆分

| 里程碑 | 内容 | 验收 |
|---|---|---|
| M0 | 契约冻结：窗口 query、voice outlet 通道、跨窗广播消息、scene 执行错误码 | schema/类型/单测；老入口兼容 |
| M1 | 独立窗：frameless 窗管理器、自绘标题栏、入口改造、位置记忆、关闭/回退 | 真机：双击开窗、主窗不动、拖拽/缩放/关闭可用、关窗不退出、回退可用 |
| M2 | 多出口语音：broker、owner 广播、非 owner 静音、relay 过滤 | 真机：两窗交替说话，无重叠、无抢麦、气泡归属正确 |
| M3 | 跨窗同步与体验：BroadcastChannel、私聊窗 UI 收口、回到工作台 | 真机：两窗同会话消息一致；私聊窗无工作台控件 |
| M4 | 场戏执行 + 字幕播放对齐 | `scene` 真机执行；50 条语音 + 5 句批量气泡对齐 |
| M5 | 验收与发布：全量门禁、真机矩阵、发行说明与博客 | `pnpm check`、单元/E2E、真机全 PASS；tag `v6.4.0` |

## 6. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 窗口形态 | **frameless 自绘**、420×640、可缩放、默认不置顶；自绘标题栏含拖拽区与最小化/关闭 | 视觉与桌宠更统一；用 Electron frameless + CSS 圆角实现，不引入亚克力/模糊 |
| 页面复用 | `/chat?pet=1&host=pet-window` 复用现有聊天页，不新写一套消息 UI | 消息渲染/重试/语音已成熟，复制会长期漂移 |
| 音频出口 | 显式 claim/release + 主进程 owner 广播，不做「两个都播」 | 双声与抢麦是桌面端最刺耳的问题，必须单点仲裁 |
| 字幕归属 | 只有 owner 的中继被接受 | 防止两窗同时写桌宠气泡 |
| 跨窗同步 | BroadcastChannel + 聚焦兜底刷新，不做全量 WebSocket | 本地单机，够用且不新增服务 |
| 私聊会话 | 沿用 `kind='pet'` 单会话，不按窗口分会话 | 「同一个她」是产品前提 |
| 场景执行 | cue → 现有动作指令序列，限制 30s；只执行清单 `sceneId`，跳过项记录不静默 | 复用 M1/M2 执行器，不新开舞台运行时 |
| 字幕时序 | 播放开始驱动，不按合成完成驱动 | 解决 M5 发现的批量闪失；不改变服务端 |
| ASR 范围 | P0 文本 + TTS；P1 私聊窗 ASR，若仲裁风险大则后置 | 先保证「不打断」与「不双声」，再扩输入 |
| 数据库 | 不迁移 | 会话 kind 已存在；窗口状态不属于用户数据 |

## 7. 风险与取舍

| 风险 | 对策 |
|---|---|
| 双窗口争音频/麦克风 | broker 单点仲裁；非 owner 直接丢音频帧；切 owner 先 cancel 再授权 |
| 两窗同时打开同一私聊导致重复流 | 每个窗口只在自己的发送回合订阅 SSE；跨窗只同步消息，不共享流 |
| 新窗口内存/首屏变慢 | 复用现有 chat bundle；窗口懒创建；M5 记录主窗 heap 与桌宠 canvas |
| frameless 拖拽/缩放/高 DPI 兼容 | 自绘标题栏提供 drag/no-drag 分区；按钮保留键盘焦点与 aria-label；缩放走 Electron `resizable`；位置按工作区像素夹取；提供「重置位置」菜单 |
| frameless 透明窗在部分显卡发灰/残影 | 仅外框透明，内容卡片不透明；不做 blur/亚克力；M1 真机矩阵覆盖常见缩放比例 |
| 窗口位置在多显示器/缩放异常 | 打开前按工作区夹取；记忆失败回落居中；提供「重置位置」菜单 |
| 回退路径分叉 | `host=pet-window` 只影响布局与窗口行为；核心会话/语音仍走同一链路 |
| scene 超出桌宠能力 | 只执行单 actor cue；多席/舞台 cue 返回 `unsupported_avatar` + `missing`；30s 上限 |
| 字幕改播放驱动后丢句 | 队列保留 fragment；静音帧跳过；50 条逐轮 + 批量抽样双口径 |
| 关闭私聊窗误退出应用 | 关闭只关窗；主窗关闭才走应用退出；托盘可重开 |

## 8. Non-Goals（本版明确不做）

- 不做私聊窗内嵌 3D 形象（新增渲染进程与 VRM 成本，留后续）；
- 不做多角色跨席编排、表演录制导出、第三方动作/道具包市场；
- 不重做工作台布局与助手体系；
- 不引入云端 TTS/ASR，不改变本地优先；
- 不新增数据库表或备份 schema；
- 不做移动端/远程私聊。

## 9. 验收与测试

- 单元：窗口 query/位置夹取、broker 状态机、跨窗广播、scene→sequence 转换、字幕帧调度；
- E2E（Playwright，主窗）：`/chat?pet=1&host=pet-window` 布局、无工作台控件、消息发送；
- 真机（CDP，双窗口）：开窗/关窗/回退、双窗音频互斥、麦克风租约、跨窗消息同步、scene 执行、50 条语音字幕；
- 门禁：`pnpm check`、`pnpm test:unit --concurrency=2`、`sync-version:check`；
- 发布：版本 6.4.0、发行说明、路线图索引、v6.4 博客（按批准范围）。

## 10. 已定决策

1. 私聊窗用 **frameless 自绘**：自绘标题栏 + 拖拽区 + 最小化/关闭，窗口圆角由 CSS 绘制，不做亚克力/模糊；
2. 语音输入放 **P1**：P0 先文本 + TTS，把不双声/不抢麦做稳；P1 再接私聊窗 ASR 与麦克风租约；
3. `scene` 只覆盖 **能力清单场戏**：多席/舞台 cue 明确拒绝，任意内联 beats 留后续；
4. M0 先产出 `contracts.md`，冻结窗口 query、voice outlet 通道、跨窗广播、scene 错误码，再进入实现。
