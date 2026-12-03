# v6.8 任务清单

> 状态：M0–M2 已完成，M3 构图/降级与 M4–M5 待做。

## M0 场景组契约

- [x] **T0.1** `vrm/props/scene-sets.ts`：`SceneSetItem` / `SceneSetSpec` / `SCENE_SETS`（pet / stage 两套预设）。
- [x] **T0.2** `BEHAVIOR_SCENES`：`behavior.work-focus → scene.desk-work`，单一映射。
- [x] **T0.3** `scenePlacements` 转成现有 `StagePropPlacement`；`validateSceneSet` 对未登记/非 stage 道具 fail-closed。
- [x] **T0.4** 测试：场景组只引用 stage 道具；行为映射存在；桌面小物落在 `topY`；非法组合被拦下。

## M1 课桌资产组

- [x] **T1.1** `generate-props.mjs` 新增 `desk.glb`（0.62×0.32，桌面 0.955m，四条腿 + 横撑）。
- [x] **T1.2** 新增 `laptop.glb`（底座 + 键盘 + 屏幕，屏幕朝局部 -Z）与 `papers.glb`（三张纸）。
- [x] **T1.3** `prop-manifest.ts` 登记三个 stage 道具；`desk.topY = 0.955`，laptop/papers 落桌面。
- [x] **T1.4** 资产体积：desk 35.3 KB + laptop 62.6 KB + papers 33.3 KB = 131.2 KB（目标 ≤150 KB）。

## M2 行为联动挂载

- [x] **T2.1** 场景组复用 `syncStageProps`：整组出现/收起，不新增第二套摆放通道。
- [x] **T2.2** `usePetPresence` 行为切换时先同步场景组再播行为；退出/打断/卸载时收起。
- [x] **T2.3** `usePetStageRuntime` 把 `showScene/hideScene` 接到 controller 的 `syncStageProps`。
- [x] **T2.4** 单测：场景组校验、落点、映射；props/presence 32 项通过。

## M3 构图与降级

- [x] **T3.1** 桌宠窗构图：桌面 NDC 顶部 x ≈ ±0.61（不裁切）；笔记本屏幕顶 1.078m < 头 1.293m；双手 0.986m，高于桌面 3cm。
- [ ] **T3.2** 舞台预设实拍：三席演员不再共用世界原点，v6.9 接每席锚点后再验收。
- [ ] **T3.3** 设置开关 `petScenePropsEnabled`（默认开）+ 低配模式只保留桌子。
- [ ] **T3.4** 资产加载失败/关闭开关时回落「无桌伏案」，只 warn 一次。

## M4 真机与回归

- [x] **T4.1** 手工 `syncStageProps` 真机：桌/笔记本/纸张挂载与收起，`props.ids` 清空，舞台子节点无残留。
- [ ] **T4.2** presence 真实触发：打字/working 时自动出现，停止后收起；剧本打断不残留。
- [ ] **T4.3** 现有 v6.6/v6.7 巡检与行为回归。

## M5 收尾

- [ ] **T5.1** `pnpm check`、`pnpm test`、avatar 全量、motion 构建全绿。
- [ ] **T5.2** 文档：changelog / pitfalls / 场景组说明；README 状态收口。
- [ ] **T5.3** 提交到 `plan/v6.8`，不 tag、不推送。

验收：work-focus 期间自动出现桌 + 笔记本 + 纸张；退出后无残留；270×480 不裁切、不遮脸；关闭开关回落无桌伏案。
