# v6.6 任务清单

> 状态：M0/M1/M2 代码与测试已完成，待真机锚点调优与全量门禁。每项完成后勾选，并在提交信息中带任务号。

## M0 坐标系归一

- [x] **T0.1** `apps/web/src/features/avatar/animation/skeleton.ts`：`Skeleton` 增加可选 `rigFrame`（默认 `{x:1,z:1}`）与只读访问器。
- [x] **T0.2** `apps/web/src/features/avatar/animation/pose.ts`：`applyPose` 对躯干链（`hips/spine/chest/neck/head` + `*UpperLeg/*LowerLeg/*Foot`）按 `rigFrame` 取反 x/z；手臂、手、手指不参与。
- [x] **T0.3** `apps/web/src/features/avatar/animation/adapters/vrm.ts`：`createVrmSkeleton(normBones, rigFrame?)`、`VrmAnimationRuntime` 构造透传。
- [x] **T0.4** `apps/web/src/features/avatar/vrm/vrm-pose-layer.ts`：按 `vrm.meta.metaVersion` 生成 `rigFrame`（缺失时回落 `pitchSign`）并传给 runtime。
- [x] **T0.5** `apps/web/src/features/avatar/animation/__tests__/audit/vrm-rig.ts`：`loadModelRig` 增加 `{ rotateVRM0?: boolean }`，默认 `true`。
- [x] **T0.6** 单测：`animation/__tests__/pose.test.ts` 断言躯干取反、手指四元数不变。
- [x] **T0.7** 审计：新增 `animation/__tests__/audit/pose-frame.test.ts`，三模型上 `pose.bow/hug/eat-hold` 向前、`pose.yawn` 向后，手型四元数在两种场景旋转下一致。
- [x] **T0.8** `pnpm --filter @wbfm/web exec vitest run src/features/avatar/animation` 42 文件 260 项通过；golden 快照未变（记录的是欧拉数据）。

验收：鞠躬在真机前倾；`pose.yawn` 后仰；手型无回退；审计测试可复现「回退 T0.2 即失败」。

## M1 持物组件

- [x] **T1.1** `packages/motion/src/poses/hands.ts`：新增 `support`、`stem-grip` 手型与左右手 pose；持物手型不写 `Hand` 骨（`HOLD_SHAPES` 白名单）。
- [x] **T1.2** `apps/web/src/features/avatar/animation/arms/intents.ts`：新增 `CUP_SUPPORT_RIGHT`、`STEM_GRIP_RIGHT`、`PHONE_HOLD_RIGHT`、`MIC_HOLD_RIGHT` 与 `mirrorIntent`。
- [x] **T1.3** 新增 `animation/arms/prop-grips.ts`：`PropGripSpec`、`PROP_GRIPS`、`HOLD_GRIP_BY_POSE`、`gripPoseForHand`。
- [x] **T1.4** `animation/adapters/vrm-executors.ts`：注册 `pose.hold-cup/stem/phone/mic`；`pose.prop-hold` 改由 generic grip 接管，行为不变。
- [x] **T1.5** `apps/web/src/features/avatar/vrm/prop-hold-pose.ts`：行为占臂时按 grip 手型回落 `pose.hand-{side}-{shape}`。
- [x] **T1.6** `apps/web/src/features/avatar/vrm/props/prop-manifest.ts`：杯/花/手机/麦克风改挂对应 grip pose 与锚点参数；book/pen/bowl/guitar 保持现状。
- [x] **T1.7** `apps/web/src/features/avatar/vrm/props/vrm-prop-mount.ts`：`PropSpec` 增加 `alongY` / `pitch`；位置与朝向在世界空间合成后再转手局部。
- [x] **T1.8** 测试：`prop-manifest.test.ts` 校验 grip 映射；`hands.test.ts` 校验新手型；`prop-grips.test.ts` 校验执行器/手型/掌心语义；`prop-grip-audit.test.ts` 在真实 VRM0 骨架上校验掌心法线与握力排序。
- [x] **T1.9** 挂载回调按该道具的 `pose/hand` 摆臂（`vrm-controller.ts` → `VrmPropLayer.prepare`），修掉「按固定端杯姿势定位后再纠正」导致的花/手机歪斜。
- [x] **T1.10** `attach` 不自动播放道具动画，`use(id)` 才启动；茶杯持有时保持竖直，手机不再持续抬起。
- [x] **T1.11** 真机截图：杯竖直落掌、花拳握花茎且花头在手之上、手机屏幕朝角色。
- [x] **T1.12** 挂载朝向改为模型空间锚定：背对时挂花、转回正面后花仍竖直（新增 `vrm-prop-mount.test.ts` 转身回归）。

验收：cup 掌心 +Y 点积 ≥ 0.85；stem 掌心 inward 点积 ≥ 0.85 且手指为拳；道具无穿模；attach/detach 正常。

## M2 组合审计与去重

- [x] **T2.1** `animation/adapters/vrm-executors.ts`：删除与 L1 重复的 `*_TORSO`，改用 `applyPose(skeleton, L1_POSE, { weight, mask: TORSO_MASK })`；仅保留 L1 中不存在的 `STRETCH_TORSO`。
- [x] **T2.2** 审计期望表：`pose.bow/hug/eat-hold` 向前，`pose.yawn` 向后（`pose-frame.test.ts`）。
- [x] **T2.3** `docs/wiki/motion-library/pitfalls.md` 增加 #46「VRM0 X/Z 镜像」与 #47「持物必须声明 grip」。
- [x] **T2.4** `docs/wiki/motion-library/standards.md` §2.5 与代码落点表；`changelog.md` 记录 v6.6。
- [x] **T2.5** 跑全量 `pnpm test`（web 404 文件 1961 项）+ `pnpm check`，修掉受影响的测试与结构预算。

验收：躯干值只有 L1 一个来源；姿势/道具审计全绿；文档记录了根因与规则。

## M3 验收与收尾

- [x] **T3.1** 门禁：`pnpm check`、`pnpm test`、`pnpm check:arms` 全绿。
- [x] **T3.2** 真机：`moment.bow` 截图确认前倾；杯竖直落掌、花拳握花茎、手机屏幕朝角色；小剧场 `/stage?stage=play` 三席播一集正常。
- [x] **T3.3** 回归：手型 curl、掌心 roll、行为打断、场景结束卸载、道具 attach/detach 均由测试与真机覆盖。
- [x] **T3.4** 文档：README/changelog/pitfalls/standards 已更新；发布 tag 与 release notes / 博客待用户确认。

验收：spec 第 7 节 7 条全部满足；无新增 silent catch、文件行数与目录预算不破。

## M4 姿势与动作真机巡检（2026-12-03）

- [x] **T4.1** 真机巡检 62 姿势 + 39 动作 + 15 行为（116 项），中立重置后逐项采样骨骼坐标与截图。
- [x] **T4.2** 修复抱臂：`CROSSED_ARMS` 意图，上臂外张、前臂胸前交叠；`motion.arms-crossed` 同步生效。
- [x] **T4.3** 修复护头：新增 `GUARD_HEAD` 意图，双手抬到头侧。
- [x] **T4.4** 修复撑桌悬空：`LEAN_DESK` 双腿回正，脚落回地面；`behavior.work-focus` golden 同步更新。
- [x] **T4.5** 单姿势预览 / `applyPose` 直出接入 `POSE_ARM_INTENTS`，与动作采样共用同一张意图表。
- [x] **T4.6** 新增 `pose-intent-audit.test.ts`（抱臂/护头/撑桌），avatar 全量与 `pnpm check` 通过。
- [x] **T4.7** 记录已知限制：坐/跪/蹲姿势需要 seat/root 锚点，独立预览会悬空；详见 [pose-audit.md](./pose-audit.md)。
- [x] **T4.8** 修复伏案「僵尸感」：`LEAN_DESK` 抬头露脸、双手收窄抬高；`behavior.work-focus` 的 `look down` 0.8→0.1；golden 同步更新。

## M5 语义层收归 motion（2026-12-03）

> 背景：M4 修 bug 时发现同一姿势在「预览 / 动作 / 行为」三条路径解析不同，根因是手臂意图与 grip 在 web、姿势数据在 motion，库外补坐标成了默认修法。

- [x] **T5.1** `packages/motion/src/contracts.ts`：新增 `ArmVec` / `ArmIntent` / `ArmPair`；`PoseDefinition` 增加可选 `arms`。
- [x] **T5.2** 新增 `packages/motion/src/poses/semantics/intents.ts`：手臂意图常量表 + `mirrorIntent` / `palmInward`（由 web `animation/arms/intents.ts` 搬入）。
- [x] **T5.3** 新增 `poses/semantics/pose-intents.ts`：`POSE_ARM_INTENTS` 姿势 → 左右手臂意图。
- [x] **T5.4** 新增 `poses/semantics/grips.ts`：`PropGripSpec` / `PROP_GRIPS` / `HOLD_GRIP_BY_POSE` / `gripForPose` / `gripPoseForHand`。
- [x] **T5.5** 新增 `poses/semantics/registry.ts`：`withArmSemantics` 给姿势附加 `arms` 并剥离 `bones`/`variants` 中的手臂欧拉；`POSES` 改为该函数产出。
- [x] **T5.6** web 三条路径统一：`applyPose` 用 `pose.arms ?? POSE_ARM_INTENTS[id]`；`resolveTrack` 透传 `arms`（含动作过渡段 `lerpArmPair` 插值）；`Composer` 新增 `armSolver` 回调按 mask 求解。
- [x] **T5.7** 删除 web 侧 `animation/arms/{intents,pose-intents,prop-grips}.ts`，全部改从 `@wbfm/motion/poses` 导入（含 6 个测试文件）。
- [x] **T5.8** 新增 `poses/semantics/semantics.test.ts`：无手臂欧拉残留、`POSE_ARM_INTENTS` 与 `POSES.arms` 一致、grip 的 `poseId` 与手型合法、`lerpArmPair` 端点/中点正确。
- [x] **T5.9** 结构门禁：语义文件集中在 `poses/semantics/` 子目录，`poses` 直接文件数与 300 行上限不破。
- [x] **T5.10** 门禁：`pnpm --filter @wbfm/motion typecheck/test/build`、`pnpm --filter @wbfm/web typecheck`、avatar 全量 116 文件 683 项、`pnpm test`（web 406 文件 1965 项）、`pnpm check` 全绿。
- [x] **T5.11** 真机复测：抱臂、护头、撑桌、伏案、持物杯/花无回退；`behavior.work-focus` 结束后手臂回到待机；`/stage?stage=play` 三席起播正常。
- [x] **T5.12** 文档：spec 3.5 / tasks M5 / changelog / pitfalls / standards / pose-audit 记录「语义层收归 motion」与边界。
- [x] **T5.13** `collectTrackBones` 在姿势带 `arms` 时登记手臂骨骼，避免行为结束后手臂停在最后一帧。

验收：手臂意图与 grip 在仓库内只有 motion 一份真源；库外不再需要补手臂欧拉；`@wbfm/motion` 仍不含 three.js。

## 依赖与顺序

```mermaid
flowchart LR
  M0[M0 坐标系归一] --> M1[M1 持物组件]
  M1 --> M2[M2 组合审计]
  M2 --> M3[M3 验收]
```

- M0 必须先做：M1/M2 的审计依赖正确的躯干方向。
- M1 与 M2 的数据去重可分开提交；M3 只在全量门禁通过后进行。
