# v6.13 任务清单

> 状态：📋 方案已定，待实施。目标是把「演员 / 家当 / 尺寸 / 镜头 / 音乐 / 剧本」收进一个演出会话，并把可扩展内容从代码迁到注册表。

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

## M0 演出会话与所有权

- [ ] **T0.1** `PerformanceSession` 契约（shared）：cast（含客串）、场景组归属、道具归属、缩放、镜头、音频、降级清单。
- [ ] **T0.2** 所有权矩阵文档：每一类写入（behavior/scene/prop/scale/camera/audio）只允许一个 owner 写，其他 owner 提交意图。
- [ ] **T0.3** 纯函数 reducer：`applyIntent(session, intent)` 合并意图、按帧台账优先级仲裁、冲突写 degraded/conflict。
- [ ] **T0.4** 舞台剧本接入：cue → intent；会话统一调用 `syncStageScene / attachProp / setScale / playBehaviorNow`。
- [ ] **T0.5** presence 接入：行为切换提交 intent，不再直接写场景组；保留旧路径开关一个版本。
- [ ] **T0.6** 会话结束统一清理：行为、场景组、手持道具、缩放、客串显隐。

## M1 内容注册表

- [ ] **T1.1** `scene-sets.json` 内容包 schema：id、presets、items（prop/key/seat/坐标）；加载后与内置合并，id 冲突拒绝。
- [ ] **T1.2** `guests.json` 角色卡：id、model、name、默认 scale、声音偏好；未登记模型拒绝。
- [ ] **T1.3** 校验：scene → prop 已登记、guest → model 存在、scene cast → actor/guest 可解析、许可白名单。
- [ ] **T1.4** 审计：内容包来源/版本/许可写入 `ASSETS-LICENSE.md` 或包清单；加载失败只用内置并面板提示。
- [ ] **T1.5** 验收：外部包新增 `scene.picnic`（2 道具）+ `guest:neighbor`，只改 JSON/GLB 生效。

## M2 fail-closed 全覆盖

- [ ] **T2.1** 桌宠/剧本侧：未知 prop / scene / guest 进降级清单（舞台已有 motion/behavior/pose/scene/actor）。
- [ ] **T2.2** 客串模型加载失败：记 `degraded(guest)`，台词照念（画外音），模型不出现。
- [ ] **T2.3** 内容包/注册表加载失败可见：不合并、不中断，面板展示原因。
- [ ] **T2.4** 生成输出：引用未登记 actor/prop/scene/guest 整条拒绝，不做静默替换。

## M3 生成器原语派生

- [ ] **T3.1** `ScriptPrimitiveCatalog` 增加 `guests`（来自 guests 注册表）；`scenes` 来自注册表而非代码常量。
- [ ] **T3.2** 提示词由目录自动生成：去掉手写「可用原语」白名单段落。
- [ ] **T3.3** 生成期校验：guest 必须声明并被 cast 引用、时间窗合法、model 在注册表内。
- [ ] **T3.4** 三个示例：邻居借伞 / 同事送文件 / 快递员敲门（含客串入场与缩放）。

## M4 观测与调试

- [ ] **T4.1** 「演出会话」面板：演员表（含客串状态）、场景组归属、当前缩放、镜头、降级/冲突清单。
- [ ] **T4.2** `__stageDebug.session` / `__petDebug.session` 暴露同一快照，E2E 可断言。
- [ ] **T4.3** 帧台账冲突汇总进面板，不再只打 console。

## M5 验收与收尾

- [ ] **T5.1** 单测：会话 reducer 仲裁、注册表校验、原语派生、fail-closed。
- [ ] **T5.2** 集成：外部内容包 → 生成 → 播放 → 降级链路。
- [ ] **T5.3** 长跑：60 轮演出进出 + 客串 + 缩放，资源计数持平。
- [ ] **T5.4** 回归：v6.9.2 行为绑定、v6.10 场景组、v6.11 缩放、v6.12 客串。
- [ ] **T5.5** 文档与发行说明；`pnpm check`、`pnpm test`、`pnpm sync-version:check` 全绿。

## 边界与顺序

- 不做在线内容市场、模型训练、多人实时协作；
- 顺序：先会话契约 + 只读快照（M0/M4），再注册表（M1），最后收写路径与生成器（M2/M3），避免一次性重构舞台。
