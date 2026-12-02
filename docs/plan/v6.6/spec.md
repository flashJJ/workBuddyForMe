# v6.6 规格：姿态归位与持物组件化

## 1. 问题与证据

用户反馈（真机，小剧场）：

1. 鞠躬方向反了，是向后仰，不是向前倾。
2. 拿花的姿势不像正常人：花被端在髋前、掌心朝前、手指半握；期望是「掌心朝内、握拳握住花柄」。
3. 同类细节不止一处：水杯应掌心朝上托住，花应握拳握柄；怀疑动作组件组合没有按道具区分。

已定位两个独立根因：

### 1.1 躯干欧拉在 VRM0 骨架上整体镜像

- `apps/web/src/features/avatar/vrm/session/vrm-session.ts:223` 对 VRM0 调用 `VRMUtils.rotateVRM0(vrm)`，场景绕 Y 转 π。
- 归一化骨骼 rest 为单位旋转（T-pose），因此 VRM0 的骨骼局部 `+X/+Z` 与 VRM1 语义相反；`animation/__tests__/audit/vrm-rig.ts:132` 已有同口径注释。
- `apps/web/src/features/avatar/animation/pose.ts:121` 的 `quatFromEuler(x, y, z)` 直接把姿势数据写成骨骼局部欧拉，没有做 rig 归一。
- 目前只有视线/颈部叠加使用了标定：`performance/gaze.ts:59` 的 `rigPitchSign` → `vrm/vrm-pose-layer.ts:93/222/232/285`。L1 姿势与 `vrm-executors.ts` 的内联躯干没有使用。
- 结果：所有脊柱/颈/头/腿的 x、z 旋转在内置 VRM0 模型上方向相反。实例：
  - `packages/motion/src/poses/daily.ts:61` `pose.bow` 的 `spine.x = +0.36` 本意前倾，实际后仰。
  - `daily.ts:130` `pose.yawn` 的 `spine.x = -0.1` 本意后仰，实际前倾。
  - `pose.hug`、`pose.eat-hold`、`pose.stance-hands-front` 等躯干同理；头部 z 侧倾方向也被镜像。
- 手部不能一起翻：`packages/motion/src/poses/hands.ts` 的手指屈曲按手骨局部轴与左右符号编写，已在 VRM0 真机验证；全局翻转会让手指反向外翻。

### 1.2 持物是单姿态复用

- `apps/web/src/features/avatar/vrm/props/prop-manifest.ts` 中 `teacup` / `book` / `phone` / `flower` / `pen` / `microphone` 全部 `handPose: 'pose.prop-hold'`。
- `animation/adapters/vrm-executors.ts:230` 的 `pose.prop-hold` 固定 `PROP_HOLD_RIGHT`（手抬到髋前、掌心朝前）+ `HAND_RIGHT_CUP_HOLD`（半握）。
- `vrm/props/vrm-prop-mount.ts` 只按掌心法线/掌侧向摆放道具，没有「握持类型」概念。
- 结果：花、手机、麦克风都被端成杯子；杯子的掌心也不是朝上托住，而是朝前。

## 2. 目标与非目标

目标：

1. 同一份姿势数据在 VRM0 与 VRM1 骨架上产生相同的身体方向（俯仰/侧倾不反向）。
2. 持物成为可组合组件：每个道具声明 `grip`，由「手臂意图 + 手型 + 道具锚点 + 朝向」四件事组合。
3. 消除躯干数据重复，新增审计测试锁住「鞠躬向前」「杯掌朝上」「花掌朝内 + 握拳」。
4. 不引入新依赖，不改剧本/道具协议，不改舞台结构。

非目标：

- 不重做全部动作数值，只改被坐标系影响且方向可判定的项。
- 不新增 VRM1 模型导入；只保证数据语义不再绑死单一版本。
- 不把三维求解搬进 `@wbfm/motion`：three.js 求解器、`rigFrame`、资产锚点偏移仍在 web。
- （M5 修订）原「不移动手臂意图表」的目标已由用户批准作废：纯数据语义层收归 motion，见 3.5。

## 3. 设计

### 3.1 M0：rig 归一（坐标系根因）

数据流：

```mermaid
flowchart LR
  Pose[L1 Pose / Motion 采样] --> Blend[blendPoses 欧拉插值]
  Blend --> Apply[applyPose]
  Rig[Skeleton.rigFrame] --> Apply
  Apply --> Q[quatFromEuler + rig 归一]
  Q --> Bone[归一化骨骼]
```

实现：

1. `animation/skeleton.ts`
   - `Skeleton` 构造第二参新增可选 `rigFrame?: { x: 1 | -1; z: 1 | -1 }`，默认 `{ x: 1, z: 1 }`；暴露 `readonly rigFrame`。
2. `animation/pose.ts`
   - `applyPose` 在 `quatFromEuler` 前，仅对**躯干链**应用 `x *= rigFrame.x`、`z *= rigFrame.z`。
   - 躯干链判定：`hips` / `spine` / `chest` / `neck` / `head`，以及 `/(UpperLeg|LowerLeg|Foot)$/`。
   - 手臂、手骨、手指保持原样（手型数据按手骨局部轴编写）。
3. `animation/adapters/vrm.ts`
   - `createVrmSkeleton(normBones, rigFrame?)` 透传；`VrmAnimationRuntime` 构造参数增加 `rigFrame`。
4. `vrm/vrm-pose-layer.ts`
   - 先算 `pitchSign`（已有），再构造 `rigFrame = { x: pitchSign, z: pitchSign }` 传给 runtime。
   - `vrm/vrm-controller.ts` 的 `new VrmPoseLayer(...)` 保持签名不变（内部推导），测试夹具无需改。
5. 测试
   - `animation/__tests__/pose.test.ts`：同一姿势在 `rigFrame = -1` 下，`spine/head` 的 x、z 取反，手指骨骼四元数不变。
   - 新增 `animation/__tests__/audit/pose-frame.test.ts`：用 `vrm-rig.ts` 的真实 VRM0 rig（转 π）与去旋转副本（模拟 VRM1 语义）应用 `pose.bow`，断言头/胸的世界 +Z 位移同号且向前；`pose.yawn` 同号向后；`pose.hand-right-fist` 在两种 rig 上的四元数与未归一结果一致。
   - `vrm-rig.ts` 的 `loadModelRig` 增加可选 `{ rotateVRM0?: boolean }`，默认 `true`，测试可关。

说明：`rigFrame` 只在最终欧拉→四元数处生效，`blendPoses`、快照与动作数据都不变；若既有 golden 快照记录的是骨骼四元数，需按新语义更新并在提交说明标注，仅记录欧拉数据的快照不应变化。

### 3.2 M1：持物 grip 组件

契约：

```ts
// animation/arms/prop-grips.ts
interface PropGripSpec {
  /** 持物姿势 id（manifest.handPose 指向它） */
  poseId: string;
  /** 主手（默认 right；both 主挂右手） */
  hand?: 'left' | 'right' | 'both';
  /** 右手臂世界方向意图 */
  right: ArmIntent;
  /** 左手臂（缺省由 right 镜像） */
  left: ArmIntent;
  /** 手指形态 */
  handShape: HandShapeName;
}
```

实现：

1. `packages/motion/src/poses/hands.ts`
   - `HandShapeName` 增加 `support`（掌心上托、四指微屈）与 `stem-grip`（握拳、拇指压住食指侧）。
   - 导出 `HAND_LEFT/RIGHT_SUPPORT`、`HAND_LEFT/RIGHT_STEM_GRIP`，并入 `HAND_POSES`。
   - 腕部写入白名单：`cup-hold` 之外的持物手型也不写 `Hand` 骨，避免覆盖掌心 roll；用 `HOLD_SHAPES` 集合判断。
2. `animation/arms/intents.ts`
   - 新增 `CUP_SUPPORT_RIGHT`：大臂近垂、前臂前平举、掌心 `[0, 1, 0.15]`（朝上）。
   - 新增 `STEM_GRIP_RIGHT`：手在胸腹前、掌心 `palmInward('right')`（朝内）、前臂略上折。
   - 新增 `PHONE_HOLD_RIGHT`：掌心朝内、前臂约 45°。
   - 新增 `MIC_HOLD_RIGHT`：掌心朝内、手近嘴。
   - 提供 `mirrorIntent(intent)` 生成左手，避免左右手数值漂移。
3. 新增 `animation/arms/prop-grips.ts`
   - 注册 `cup` / `stem` / `phone` / `mic` / `generic`；导出 `PROP_GRIPS`、`HOLD_GRIP_BY_POSE`、`gripPoseForHand(side, shape)`。
4. `animation/adapters/vrm-executors.ts`
   - 用 `holdExecutor(grip)` 注册 `pose.hold-cup` / `pose.hold-stem` / `pose.hold-phone` / `pose.hold-mic`。
   - `pose.prop-hold` 保留为 generic，兼容旧剧本/旧内容包。
5. `vrm/prop-hold-pose.ts`
   - 行为已占用该侧手臂时，按 grip 的手型返回 `pose.hand-{side}-{shape}`，不再固定 `cup-hold`。
6. `vrm/props/prop-manifest.ts`
   - `teacup` → `pose.hold-cup`，`contact: 0.005`、`lateral: 0.01`（杯底落在掌心）。
   - `flower` → `pose.hold-stem`，`contact: 0.02`、`yaw: 0`（花面朝前）、新增 `alongY` 把花茎中点送进拳心。
   - `phone` → `pose.hold-phone`，掌心朝内，`yaw: Math.PI` 让屏幕转向角色。
   - `microphone` → `pose.hold-mic`。
   - `book` / `pen` / `bowl` / `guitar` 保持现有姿势（v6.6 不做书本双手握持，避免未验收的锚点回归，留作后续）。
7. `vrm/props/vrm-prop-mount.ts`
   - `PropSpec` 增加 `alongY?: number`（沿世界 Y 抬升，米）与 `pitch?: number`（绕世界 X 倾斜，弧度），默认 0，保持现有道具行为。
   - 位置在世界空间先加 `alongY` 再转到手局部；朝向锚定在模型空间（`sceneWorld⁻¹ × handWorld`），转身不会把花转倒。
8. 组合修正
   - `VrmPropLayer` 的挂载前摆臂回调改为 `(pose, hand)`，按该道具的 grip 摆臂再挂载（此前固定 `pose.prop-hold`，道具按错误手型定位后再被逐帧纠正，花/手机因此歪斜）。
   - `attach` 默认不播放道具自身动画，`use(id)` 才启动；茶杯持有时保持竖直，手机不再持续抬起。
9. 测试
   - `prop-manifest.test.ts`：hand 道具的 `handPose` 必须命中对应 grip。
   - 新增 `prop-grip-audit.test.ts`：真实 VRM0 rig 上求解 cup/stem/phone/mic，掌心世界法线与期望方向点积 > 0.85；握力弯曲度 `stem-grip > cup-hold`。
   - `vrm-prop-layer.test.ts`：prepare 收到该道具的 `pose.hold-cup`，且 attach 不自动播放道具动画。
   - `vrm-prop-mount.test.ts`：场景旋转（转身）后，道具在模型空间的朝向保持不变。

### 3.3 M2：组合审计与躯干去重

1. `vrm-executors.ts` 删除与 L1 重复的内联躯干（`BOW_TORSO` / `YAWN_TORSO` / `HUG_TORSO` / `HIPS_TORSO` / `CHIN_TORSO` / `SCOLD_TORSO` / `EAT_TORSO` / `FLINCH_TORSO` / `NUZZLE_TORSO`），改为：
   ```ts
   applyPose(skeleton, BOW, { weight, mask: TORSO_MASK });
   ```
   L1 中只登记 id 的 `STRETCH_CYCLE` 保留运行时 `STRETCH_TORSO`，注明来源。
2. `docs/wiki/motion-library/pitfalls.md` 增加两条：
   - VRM0 归一化骨骼 X/Z 镜像：躯干俯仰/侧倾必须走 `applyPose` 的 rig 归一，不要按局部欧拉拍数值。
   - 持物必须声明 grip（手臂意图 + 手型 + 锚点 + 朝向），禁止复用单一 `pose.prop-hold`。
3. `docs/wiki/motion-library/standards.md` 增加「新增姿势/道具的自检清单」；`changelog.md` 记录 v6.6。
4. 新增 `animation/__tests__/audit/pose-frame.test.ts` 的期望表：`pose.bow` 向前、`pose.hug` 向前、`pose.eat-hold` 向前、`pose.yawn` 向后、`pose.scold-huff` 向后。

### 3.4 M3：验收

1. 门禁：`pnpm check`、`pnpm test`、`pnpm check:arms`。
2. 真机：Electron dev（Web 42337 / CDP 42338）。
   - 点身体触发 `moment.bow`，正面 + 侧面截图，确认向前鞠躬、手不藏到身后。
   - 道具调试键 `1` 杯 / `5` 手机 / `6` 花，确认：杯掌心朝上托住、花掌心朝内握拳握柄、手机屏幕朝人。
   - 小剧场 `/stage?stage=play` 播一集，确认无回归。
3. 文档收尾：更新 `docs/wiki/motion-library/changelog.md`；如走版本发布，再按流程补 release notes / roadmap / 博客（tag 需用户确认）。

### 3.5 M5：语义层收归 `@wbfm/motion`

M4 暴露的 4 个姿势异常（抱臂变叉腰、护头变叉腰、撑桌悬空、伏案僵尸感）根因同类：**手臂意图表、姿势注册与持物 grip 都在 web，motion 的姿势数据只能写欧拉兜底**，于是出现三套真源：

1. 单姿势预览：`VrmAnimationRuntime.applyPose` 直接用 `pose.bones` 里的手臂欧拉；
2. 动作采样：`applyMotionArmIntent` 查 web 的 `POSE_ARM_INTENTS`；
3. 行为 Composer：`ComposeTrack.arms` 查询后再调求解器。

同一个姿势 id 在三条路径上可能给出不同手臂，库外补坐标就成了默认修法。

设计：

1. 纯数据语义进 motion（`packages/motion/src/poses/semantics/`）：
   - `intents.ts`：`ArmIntent` / `ArmPair` / 常量表 / `mirrorIntent` / `palmInward`（由 web `animation/arms/intents.ts` 搬入）；
   - `pose-intents.ts`：`POSE_ARM_INTENTS`（姿势 id → 左右手臂意图）；
   - `grips.ts`：`PropGripSpec` / `PROP_GRIPS` / `HOLD_GRIP_BY_POSE` / `gripForPose` / `gripPoseForHand`；
   - `registry.ts`：`withArmSemantics(base)` —— 给带意图的姿势附加 `arms`，并剥掉 `bones`/`variants` 里的手臂欧拉；
   - `index.ts`：命名空间导出（`ARM_INTENTS`）+ 具名导出。
2. `PoseDefinition` 增加 `arms?: ArmPair`；`POSES` 导出即携带 arms。**含义：有 arms 的姿势，运行时只能走手臂求解器，不得再写 upperArm/lowerArm/hand 欧拉兜底。**
3. web 三条路径统一读 `pose.arms ?? POSE_ARM_INTENTS[id]`：
   - `applyPose` 直出（预览/空轨）；
   - `resolveTrack` 把 `arms` 带进 `ComposeTrack`；
   - `Composer` 新增 `armSolver` 回调，在 `applyPose` 后按 mask 求解手臂。
4. 留在 web 的部分（有意不搬）：`arms/solver.ts`（three.js 向量/四元数求解）、`rigFrame` 归一、执行器里的世界方向映射、道具资产锚点偏移。
5. motion 内新增纯数据测试 `poses/semantics/semantics.test.ts`：
   - 带 arms 的姿势在 `POSES` 里不得残留手臂欧拉；
   - `POSE_ARM_INTENTS` 与 `POSES[id].arms` 完全一致（防双真源）；
   - grip 的 `poseId` 必须是运行时执行器 id（`pose.hold-*` / `pose.prop-hold`），左右手型必须存在于 `HAND_POSES`。

结构约束：`packages/motion/src/poses` 直接文件数已达上限，语义文件全部放 `poses/semantics/` 子目录；`poses/index.ts` 只保留姿势常量与 `POSES` 组装。

## 4. 影响面清单

| 动作 / 组合 | 现状（VRM0） | 修复后 |
| --- | --- | --- |
| `behavior.bow` / `pose.bow` | 后仰 | 前倾，手自然前摆 |
| `behavior.yawn` | 前倾 | 后仰 |
| `behavior.hug` / `pose.react-flinch` | 后仰 | 前倾环抱 |
| `behavior.hands-on-hips` / `scold-fat` | 头侧倾反向、后仰/前倾错 | 侧倾与后仰语义正确 |
| `behavior.chin-rest` | 头/颈方向镜像 | 托腮方向正确 |
| `pose.eat-hold` / `eat-cycle` | 躯干后仰 | 略前倾看碗 |
| `pose.stretch-cycle` | 躯干前倾 | 后仰伸懒腰 |
| `pose.lean-desk` | 躯干方向镜像 | 伏案前倾 |
| 茶杯 / 花 / 手机 / 麦克风 | 统一「端杯」 | 各自 grip：托、握、持、举 |
| 书本 / 碗 / 笔 / 吉他 | 部分复用端杯 | 保持原有姿势；书本双手握持留后续 |

## 5. 契约与兼容

- `Skeleton` 构造新增可选参数，默认值保持旧行为；`createVrmSkeleton` / `VrmAnimationRuntime` 同步透传。
- `PropSpec` 新增可选 `alongY` / `pitch`；旧 manifest 不填即 0。
- `HandShapeName` 扩展属于新增枚举值；`HAND_POSES` 数量变化需同步快照。
- 新增 `pose.hold-*` 姿势 id；旧 `pose.prop-hold` 保留。
- `PoseDefinition` 新增可选 `arms?: ArmPair`（M5）；`POSES` 对外只暴露带 arms 的快照，带意图姿势的手臂欧拉在导出时剥离。
- `@wbfm/motion/poses` 新增语义子路径导出（`ARM_INTENTS` / `POSE_ARM_INTENTS` / `PROP_GRIPS` 等）；web 侧同名模块删除，旧导入路径不再可用（仓内已全量迁移）。
- 无 shared schema / 网络协议 / 数据库变更。

## 6. 风险与回滚

| 风险 | 缓解 |
| --- | --- |
| 归一误伤手指 | 躯干链白名单 + 手部四元数不变的单测 + `check:arms` |
| 部分姿势原本按 VRM0 手调 | 逐动作真机回归清单（第 4 节）；异常项单独调数值，不改归一逻辑 |
| 道具 GLB 原点不同导致锚点错 | 用 `alongY/pitch/yaw` 调，不改资产；调试键逐个截图 |
| 快照大面积变化 | 先确认快照记录的是欧拉还是四元数；只更新语义确实变化的项 |

回滚：M0/M1 各自独立提交；如真机验收失败，可单独 revert 对应提交，保留另一部分。

## 7. 验收标准

1. `pose.bow` 在三个内置 VRM 上头部世界 Z 位移为正（向前），截图确认。
2. `pose.yawn` 头部世界 Z 位移为负（向后）；`pose.hug` 为正。
3. 花：右手掌心法线与「朝身体中线」点积 ≥ 0.85，手指为握拳（弯曲度高于 cup-hold），花茎穿过拳心。
4. 杯：掌心法线与世界 +Y 点积 ≥ 0.85，杯底落在掌心且杯身竖直。
5. 手机：掌心朝内，屏幕朝角色；麦克风：握拳、手近嘴。
6. `pnpm check`、`pnpm test`、`pnpm check:arms` 全绿；现有手型/掌心 roll 无回退。
7. 小剧场播一集无回归；道具 attach/detach、行为打断、场景结束卸载正常。
8. （M5）同一姿势 id 在「单姿势预览 / 动作采样 / 行为 Composer」三条路径解析出同一组手臂意图；motion 内纯数据测试可复现「删掉 `POSES.arms` 即失败」。
9. （M5）`packages/motion/src/poses` 目录预算与 300 行上限不破；`@wbfm/motion` 不引入 three.js 依赖。

## 8. 分支与提交

- 分支：`plan/v6.6`，已从 `main` v6.5.0 创建。
- 建议提交粒度：`fix(motion): ...`（M0）、`feat(props): ...`（M1）、`refactor(motion): ...`（M2）、`test(motion): ...`、`docs(plan): ...`。
- 发布 tag 必须经用户确认。

## 9. 审批

已确认（2026-12-03）：按 M0 → M1 → M2 → M3 全量实施；接受「躯干链归一、手臂/手/手指不动」的边界。

追加确认（2026-12-03）：M4 巡检后按用户意见做 **M5 语义层收归**——手臂意图表、姿势 arms 语义、持物 grip 搬进 `@wbfm/motion`，three.js 求解器与 rig/资产偏移留在 web。实现与验收结果见 [tasks.md](./tasks.md) 与 changelog；发布 tag 仍需用户确认。
