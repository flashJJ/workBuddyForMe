# v6.10 任务清单

> 状态：✅ 已收口（6.10.0）。自动化和门禁已全绿；T5.2 / T5.3 的真机矩阵与长跑留桌面端补测。

## M0 契约与兼容

- [x] **T0.1** `SceneSetItem` 增加 `key?`（实例键，缺省=道具 id）与 `seat?`（left/center/right）；`validateSceneSet` 校验 key 唯一、prop 已登记、seat 合法。
- [x] **T0.2** `StagePropPlacement` 增加 `prop?`；`VrmPropLayer` 落点表按实例键维护，资产按 prop 查 manifest；旧数据缺省映射零回归。
- [x] **T0.3** `scenePlacements()` 透传 key/prop/seat；旧快照与内置场景组回归通过。

## M1 场景道具（7）

- [x] **T1.1** 生成器新增 `chair` / `sofa` / `bookshelf` / `whiteboard` / `plant` / `rug` / `projector-screen` 工厂并注册。
- [x] **T1.2** manifest 登记 7 个场景道具（topY / rotationY / scale / 台面高度），`pnpm props:build` 产出 GLB。
- [x] **T1.3** `ASSETS-LICENSE.md` 登记；`check:assets` 覆盖单件 ≤80 KB、总量 ≤500 KB。

## M2 手持道具（6）

- [x] **T2.1** 生成器新增 `mug` / `bottle` / `umbrella` / `fan` / `notebook` / `letter` 工厂与 GLB。
- [x] **T2.2** manifest 登记握点（contact/lateral/yaw/alongY/pitch），`mug` 复用 `pose.hold-cup`、`notebook` 复用书本握持。
- [x] **T2.3** motion 新增 4 个 grip/pose：`pose.hold-bottle` / `hold-umbrella` / `hold-fan` / `hold-paper`，进 `POSE_ARM_INTENTS` 与执行器；补持物审计。
- [x] **T2.4** golden 仅新增条目；旧姿势快照不变。

## M3 场景组（3）

- [x] **T3.1** `scene.study-room`（desk/chair/bookshelf/lamp/papers）pet + stage 双预设。
- [x] **T3.2** `scene.living-room`（sofa/rug/plant/table）pet + stage 双预设。
- [x] **T3.3** `scene.meeting-room`（table/whiteboard/chair×2/projector-screen）pet + stage 双预设，验证同 id 双椅。
- [x] **T3.4** 桌宠构图校验（不裁切、脚不穿地毯）；行为映射评估（暂不新增 BEHAVIOR_SCENES）。

## M4 舞台接线

- [x] **T4.1** `use-stage-script` 增加 `scene` cue：按 `actorSlot` 下发到该演员控制器 `syncStageScene('script', ...)`。
- [x] **T4.2** 舞台落点按演员本地坐标下发（每席一份副本），支持 `seat` 标注；move 兼容。
- [x] **T4.3** 未登记场景组 / 未知 actor / 越界落点进降级清单，不静默；补单测。
- [x] **T4.4** 与共享道具共存验证：owner 席共享计划 + 各席场景组互不整表替换。

## M5 验证与收尾

- [x] **T5.1** 单测：实例键、重复 id、按席落点、旧数据兼容、舞台 scene cue 降级。
- [ ] **T5.2** 真机：4 套场景组 × 桌宠/舞台；双椅；`scene` cue 指向 left/center 落位正确。*（待桌面端补测）*
- [ ] **T5.3** 长跑 60 轮挂载/收起，GPU 资源计数首尾一致。*（待桌面端补测）*
- [x] **T5.4** 文档：changelog / pitfalls / standards / v6.10.0 发行说明 / roadmap 索引。
- [x] **T5.5** 门禁：`pnpm check`、`pnpm test`、`pnpm sync-version:check` 全绿后合入 main 并打本地 tag。

已知边界：家具无碰撞；坐姿工作与家具缩放分别留 v6.11 / 后续版本；内容包只验证道具，不覆盖场景组（v6.13）。

