# v6.9 任务清单

> 状态：✅ 已完成。剧本 scene cue 全链路（契约 / 校验 / 执行 / 生成器 / 长跑）落地；舞台多席按席锚点明确转 v6.10。

## M0 契约与校验

- [x] **T0.1** shared `SceneCue`：`{ kind:'scene', scene, action:'show'|'hide', actor? }`，进 `Cue` union 与 `cueSchema`。
- [x] **T0.2** `cueTrack` 归 `world` 轨；`cueSchema` 拒绝非法 action。
- [x] **T0.3** 原语目录增加 `scenes`（来自 `SCENE_SETS`）；`createScriptPrimitiveSets` 同步。
- [x] **T0.4** `validate.ts` 对未登记场景组 fail-closed（丢弃并记录原因）。

## M1 剧本执行

- [x] **T1.1** 新增 `scene-cues.ts`：一个剧本场景可 show/hide 多个场景组。
- [x] **T1.2** 引用计数：两个剧本场景共用同一组时，先结束的不抢卸；`end(sceneId)` 清理本场景。
- [x] **T1.3** 合并所有活动场景组为一次 `syncStageProps`，同 id 去重。
- [x] **T1.4** `VrmCueAdapter` 接入 `scene` cue 与场景结束清理。
- [x] **T1.5** 未登记场景组只 warn，不写入 stage。

## M2 生成器

- [x] **T2.1** `protocol.ts` 增加 `scene` cue 形状与「show 后要有 hide」约束。
- [x] **T2.2** 提示词原语列表追加场景组 id。

## M3 舞台

- [ ] **T3.1** 三席按席锚点：每个演员的世界位置/缩放不同，需要把场景组落点从「世界坐标」升级为「演员局部坐标 + 席位置换」；本版未做，避免三席桌面叠在同一原点。
- [x] **T3.2** 在 v6.8 已支持 `stage` 预设（单席/世界原点），多席留 v6.10。

## M4 可观测与清理

- [x] **T4.1** `__vrmDebug.state().props.ids` 可看到当前场景道具；收起后清空。
- [x] **T4.2** presence 与剧本场景结束均走同一条收起路径，不残留（v6.8 + 本版）。

## M5 验证与收尾

- [x] **T5.1** shared cues 5 项、scene-cues 3 项、validation 19 项通过。
- [x] **T5.2** 全量 `pnpm check`、`pnpm test`（web 408 文件 1974 项）通过；真机 `moment.desk-work` 场景期间 `props.ids` 含 desk/laptop/papers 三件、结束整组收起且行为回 null；长跑 60 轮 0 失败、GPU 资源计数持平（见 changelog）。
- [x] **T5.3** 文档：changelog / tasks / README / roadmap 收口。
- [x] **T5.4** 提交到 `plan/v6.9`，随 v6.9.0 统一发布。
- [x] **T5.5** `controller-target` 补 `syncStageProps` 转发：剧本侧控制器是 `createScriptControllerTarget` 包装，缺这层转发时场景组只能挂到 presence 通道，剧本 cue 挂不上桌子。

已知限制：舞台多席场景组仍按世界原点摆放，三席共用一张桌时只应有一个席位触发；按席锚点排 v6.10。

## M6 v6.9.1 场景组所有权修复

- [x] **T6.1** 场景组按占用者分槽（`StageSceneSlots`）：presence / script / directive 各一份，合并下发，同 id 先登记者优先。
- [x] **T6.2** `VrmController.syncStageScene(owner, placements | null)` 新入口；剧本 cue、presence、舞台指令全部改走分槽。
- [x] **T6.3** 行为自带场景组：`SceneCueDriver.applyBehavior()` 按 `BEHAVIOR_SCENES` 自动显示/切换/收起，与显式 scene cue 分开记账。
- [x] **T6.4** 结构收口：场景组模块迁入 `vrm/props/scene/`，父目录直接文件回到 12 以内。
- [x] **T6.5** 验证：分槽单测、scene-cues 7 项、`pnpm check` 全绿；真机 presence→script 清空后桌子保留、`moment.work-rest` 自动带桌并在行为切换时收起、`moment.desk-work` 完整出现/收起。

## M7 v6.9.2 行为驱动场景（道具反向确认）

- [x] **T7.1** 新增 `BehaviorSceneBinding`：渲染会话每帧按当前行为确认场景组（level-triggered），行为切走/无映射/开关关闭只收起自己那一槽。
- [x] **T7.2** `VrmSession` 创建控制器时建立绑定、换模型重建、rAF 内同步；只在桌宠启用（舞台多席锚点留 v6.10）。
- [x] **T7.3** presence 不再挂/收场景；`petScenePropsEnabled` 经 `VrmCanvas.scenePropsEnabled` 进入会话运行时；adapter 自动绑定移除，显式 scene cue 保留。
- [x] **T7.4** 验证：`behavior-scene.test.ts` 4 项、scene-cues 4 项；`pnpm check` / `pnpm test` 全绿；真机直接播行为自动补桌、他通道清空不影响、停止行为自动收起、`moment.desk-work` 无残留。
