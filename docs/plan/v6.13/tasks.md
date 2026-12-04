# v6.13 任务清单

> 状态：✅ M0–M5 已完成（版本 6.13.0，发行说明见 [v6.13.0](../../roadmap/v6.13.0-release-notes.md)）。目标是把「演员 / 家当 / 尺寸 / 镜头 / 音乐 / 剧本」收进一个演出会话，并把可扩展内容从代码迁到注册表。

## 现状核对（v6.12 之后）

| 能力 | 现状 | v6.13 要补 |
|---|---|---|
| actor 严格映射 | 舞台剧本已 `actorSlotStrict` fail-closed + 降级 | 剧场/会议入口统一；presence 意图同样走严格映射 |
| 场景组 | 代码 `SCENE_SETS`；舞台 scene cue 已有降级 | 内容包 `scene-sets.json` + 加载合并 |
| 道具 | 已有 prop-pack 与注册表 | action/manifest 引用校验、体积门禁补齐 |
| 动作/姿势 | motion content 快照 + 半派生原语 | action 引用校验（pose/motion/behavior） |
| 客串 | `Scene.guests` 场景内声明，无角色卡 | `guests.json` 角色卡（模型/名字/默认尺寸） |
| 生成器原语 | `registry.ts` 已从 content + props + scenes 派生 | 派生 guests / 内容包 scenes；零手写白名单 |
| 写者 | presence/剧本/导演台各自直接写控制器 | 收敛到演出会话（先仲裁+观测，再收写路径） |

## M0 演出会话契约与只读快照

> 本阶段只建契约、收意图、导快照；**不切换写者**，旧直写路径原样保留一个版本。

- [x] **T0.1** `PerformanceSession` 契约（shared）：cast（含客串）、场景组归属、道具归属、缩放、镜头、音频、降级清单。
- [x] **T0.2** 所有权矩阵文档：每一类写入（behavior/scene/prop/scale/camera/audio）只允许一个 owner 写，其他 owner 提交意图。
- [x] **T0.3** 纯函数 reducer：`applyIntent(session, intent)` 合并意图并按下列规则仲裁（不是"调用帧台账"）：
  - **骨相通道**：优先级直接取 `FRAME_PRIORITY`（base 0 / idle 5 / motion 10 / accent 12 / script 15 / seat 20 / prop 20 / overlay 30）；同优先级且区域重叠且 owner 不同时，`at` 更早者赢，后到者记 conflict；
  - **资源通道**（scene/prop/scale/camera/audio/cast）：按资源键独占（`scene:<owner>`、`prop:<instance>`、`scale:<slot>`、`camera`、`audio`、`cast`），同一键第二个写者一律 conflict，不按时间抢占；
  - **冲突/降级条目**：`{ kind: 'conflict' | 'degraded', channel, owner, other?, region?, at, reason }`，按 `channel+owner+reason` 去重，保持出现顺序；conflict 不静默、不中断演出。
- [x] **T0.4** 剧本 cue 与 presence 行为切换改为**提交 intent**，会话只记录与返回裁决；旧直写路径保留（开关沿用到 M2）。
- [x] **T0.5** 会话只读快照导出（`getSessionSnapshot()`），供 M4 面板与 debug 断言；本阶段不驱动任何渲染。
- [x] **T0.6** 单测：reducer 仲裁规则、conflict 去重、资源键独占、空会话清理期望。

> M0 落地：契约与 reducer 在 `packages/shared/src/schemas/script/performance/session.ts`；窗口单例、cue→intent 映射与 hook 在 `apps/web/src/features/stage/session/`；所有权矩阵见 [ownership.md](./ownership.md)。`SESSION_PRIORITY` 与 web `FRAME_PRIORITY` 的对齐用例在 `apps/web/src/features/stage/session/session.test.ts`。

## M1 内容注册表

- [x] **T1.1** `scene-sets.json` 内容包 schema：id、presets、items（prop/key/seat/坐标）；加载后与内置合并，id 冲突拒绝。
- [x] **T1.2** `guests.json` 角色卡：id、model、name、默认 scale、声音偏好；未登记模型拒绝。
- [x] **T1.3** **统一校验器**：在 `packages/shared` 新增 `validatePerformanceRefs(input, catalog)`（scene→prop、guest→model、cast→actor/guest、许可），加载期（T1.3）、生成输出（T2.8）、会话 intent（M0）三个时点调用同一实现，禁止三套校验。
- [x] **T1.4** 审计单一来源：内容包清单（`packages` 清单文件）为唯一事实，`ASSETS-LICENSE.md` 由脚本生成或校验，接入 `check:assets`；加载失败只用内置并面板提示。
- [x] **T1.5** 验收：外部包新增 `scene.picnic`（2 道具）+ `guest:neighbor`，只改 JSON/GLB 生效。

> M1 落地：契约与统一校验器在 `packages/shared/src/schemas/script/performance/registry/`；`prop-pack` 的 payload 目录可选携带 `payload/scene-sets.json` 与 `payload/guests.json`，由 `prop-content` 聚合（跨包 id 冲突 fail-closed）；web 侧 `usePropContent` 做加载期校验并叠加到 `scene-sets` / `guest-cards` 运行时注册表，非法条目只保留内置并收集为 `problems`（M4 面板展示）；`Scene.guests[].model` 改为可选，缺省由角色卡补全；许可覆盖检查为 `scripts/assets/check-licenses.mjs`（已接 `check:assets`）。生成期接入（T3.3）沿用同一校验器，仍未接线。

## M2 写者收口与 fail-closed

> 本阶段才切换「会话唯一写者」；切换前先跑通只读快照与混跑。

- [x] **T2.1** 舞台剧本写路径切到会话：`syncStageScene / attachProp / setScale / playBehaviorNow` 只由会话调用，cue 改为提交 intent。
- [x] **T2.2** presence 写路径切到会话：行为切换、场景组归属不再直写。
- [x] **T2.3** 会话接管统一清理：行为、场景组、手持道具、缩放、客串显隐；退出/重播/打断三态各一条断言。
- [x] **T2.4** 移除 legacy 直写开关：**计划 v6.14 删除**，本版只标记 deprecated 并在 check 中禁止新增引用。
- [x] **T2.5** 桌宠/剧本侧：未知 prop / scene / guest 进降级清单（舞台已有 motion/behavior/pose/scene/actor）。
- [x] **T2.6** 客串模型加载失败：记 `degraded(guest)`，台词照念（画外音），模型不出现。
- [x] **T2.7** 内容包/注册表加载失败可见：不合并、不中断，面板展示原因。
- [x] **T2.8** 生成输出：用 T1.3 的统一校验器拒绝未登记 actor/prop/scene/guest，不做静默替换。

> M2 落地：会话新增 `bind(writers)` 写者栈，`submit()` 裁决通过后由会话调用 writer；舞台 writer 在 `apps/web/src/features/stage/script/cues/use-stage-session-writers.ts`，清理三态在 `apps/web/src/features/stage/session/session-cleanup.ts`；legacy 开关 `LEGACY_DIRECT_WRITE` 标 `@deprecated`，`check-patterns` 的 `P9-legacy-stage-write` 禁止新增引用（已在 v6.14 M0 删除）；`cueToIntents` 补齐 prop/guest 降级，客串加载失败保留席位并隐藏渲染，生成期 `parseGeneratedScene` 追加 `validatePerformanceRefs`。

## M3 生成器原语派生

- [x] **T3.1** 扩展既有 `ScriptPrimitiveCatalog`：增加 `guests`（来自 guests 注册表）；`scenes` 改为注册表派生（现状核对已确认 poses/motions/behaviors 已派生）。
- [x] **T3.2** 提示词由目录自动生成：去掉手写「可用原语」白名单段落。
- [x] **T3.3** 生成期校验复用 T1.3 的统一校验器：guest 必须声明并被 cast 引用、时间窗合法、model 在注册表内。
- [x] **T3.4** 三个示例：邻居借伞 / 同事送文件 / 快递员敲门（含客串入场与缩放）。

> M3 落地：`ScriptPrimitiveCatalog` 新增 `guests`（角色卡 id/model/name）与 `guestModels`（内置 VRM + Live2D，单一来源 `guestModelIds()`），`scenes` 改由 `sceneSetIds()` 派生；`createScriptPrimitiveSets` 每次按当前注册表生成，内容包新增场景组无需刷新模块常量。提示词「可用原语」整段由目录拼装，客串模型不再手写，cue 形状用 `<motion id>` / `<behavior id>` 占位。生成期在统一校验器之外补「客串入场/退场不得晚于最后一条 beat」。三个客串示例在 `apps/web/src/features/avatar/script/generation/llm/guest-examples.ts`，由 `guest-examples.test.ts` 回归。

## M4 观测与调试

- [x] **T4.1** 「演出会话」面板：演员表（含客串状态）、场景组归属、当前缩放、镜头、降级/冲突清单。
- [x] **T4.2** `__stageDebug.session` / `__petDebug.session` 暴露同一快照，E2E 可断言。
- [x] **T4.3** 帧台账冲突汇总进面板，不再只打 console。

> M4 落地：面板在 `apps/web/src/features/stage/session/session-panel.tsx`（折叠在剧本状态卡内，数据来自可订阅的 `performanceSession.getSnapshot()`）；`__stageDebug` 由 `stage-debug.ts` 在舞台窗口挂载（生产/SSR 不挂载），`__petDebug.session` 通过 `registerPetSessionSnapshot` 由桌宠 presence 注册 getter（avatar 不反向依赖 stage）；帧台账冲突由 `animation/frame/conflicts.ts` 按「区域+写者组」聚合最近 20 条，面板与 `__stageDebug.conflicts` 共读。

## M5 验收与收尾

- [x] **T5.1** 单测：会话 reducer 仲裁、注册表校验、原语派生、fail-closed。
- [x] **T5.2** 集成：外部内容包 → 生成 → 播放 → 降级链路。
- [x] **T5.3** 长跑：60 轮演出进出 + 客串 + 缩放，资源计数持平。
- [x] **T5.4** 回归：v6.9.1 场景组所有权、v6.9.2 行为绑定、v6.10 场景组、v6.11 缩放、v6.11.1 站姿让位、v6.12 客串。
- [x] **T5.5** 文档与发行说明；`pnpm check`、`pnpm test`、`pnpm sync-version:check` 全绿。

> M5 落地：新增 `session/__tests__/pack-chain.test.ts`（包内 `scene.picnic` + `guest:neighbor` → 目录 → 生成 → 会话播放 → 未知引用降级）、`longrun.test.ts`（60 轮进出，收场清零、帧冲突汇总上限 20）、`regression.test.ts`（v6.9.1–v6.12 六条语义）。集成用例暴露并修复了 `validate.ts` 缓存模块加载期原语集合导致内容包场景组不被识别的问题。版本同步 6.13.0，发行说明见 [v6.13.0](../../roadmap/v6.13.0-release-notes.md)。

## 边界与顺序

- 不做在线内容市场、模型训练、多人实时协作；
- 顺序：M0 契约 + 意图提交 + 只读快照（旧直写保留）→ M1 注册表 + 统一校验器 → M2 切换唯一写者 + fail-closed → M3 原语派生 → M4 观测面板 → M5 验收；**写者切换只发生在 M2，M0 不做**。
