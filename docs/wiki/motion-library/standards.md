# VRM 动作设计规范（Normative）

> 状态：✅ 生效（2026-11-30）。适用范围：所有 VRM 姿势、动作、行为、执行器、剧本 cue 与道具持握设计。
> 目的：把「手臂/手掌跨模型变形」这类问题前置拦截，而不是等真机验收再补。
> 关联：[pitfalls.md](./pitfalls.md)（#20/#21/#27/#45）、[13-human-pose-reference.md](../../plan/archive/v3/v3.0/pet-engine/13-human-pose-reference.md)。

## 1. 核心原则

1. **世界方向优先**：需要「手落到世界某处」的关节链，用世界方向意图/执行器，不用欧拉角猜。
2. **一个自由度一个所有者**：方向、掌心 roll、手指屈曲分别有唯一最后写者；不要逐动作打补丁。
3. **跨模型一致**：验收单位是「雪团 + 冉卡露丽 + 菲比」三模型，不是单个模型好看。
4. **失败可见**：缺失意图/执行器必须计入 degraded 并在调试面暴露，禁止静默回退欧拉。

## 2. MUST（必须）

### 2.1 手臂与腿部

- **MUST** 用 `@wbfm/motion/poses` 的 `ARM_INTENTS` 常量（`upper / lower / palm` 世界方向）描述手臂目标；数值只有 motion 一份，禁止在 web 再抄一份。
- **MUST** 让每个会移动手臂的 `pose.*` 至少满足其一：
  - 登记 `POSE_ARM_INTENTS`（方向 + 掌心）；
  - 登记 `POSE_EXECUTORS`（复杂路径/大角度动作）；
  - 显式加入「不接管手臂」白名单并写明原因与到期版本。
- **MUST NOT** 用 `upperArm.x/y/z` 欧拉角表达「手落到哪里」；欧拉只允许用于不需要世界落点的微调（如轻微含胸），且不得与意图同帧写同一骨骼。
- **MUST** 抬臂超过 90° 时提供中间方向（垂臂 → 前平举 → 上举），禁止单段欧拉或直接 `aimBone` 到接近反向目标。
- **MUST** 保持肘角 5–145°，不反关节；待机肘 5–15°，不锁死。

### 2.2 动作采样与执行器

- **MUST** 让 `applyMotion` 对采样到的关键帧姿势优先命中 `POSE_EXECUTORS`；只有没有执行器/意图的姿势才走欧拉。
- **MUST** 按 `sample.t` 对 from→to 意图插值，覆盖过渡段；不得只给终点加执行器。
- **MUST** 在首尾任一端缺失意图时回退 `HANG` 并计 degraded，禁止整段放弃接管。
- **MUST** 过渡首尾锚定 `pose.arms-hang`（或明确的中立锚点）；退出阶段不得重新摆出已收完的姿势。
- **MUST** 保证同一帧手臂只有一个最后写者：执行器 > 意图 > 欧拉；待机/行为层必须让位。

### 2.3 掌心与手指

- **MUST** 用 `orientPalm`/`solveArm` 统一写掌心 roll；手骨局部 `-Y` 是掌心，必须用「拇指方向 + 掌心贴腿」双校验，不能只看单帧截图。
- **MUST** 在任何后置改写上臂的逻辑（呼吸、防穿模、crossfade）之后调用 `reapplyPalms()`。
- **MUST** 持物姿势只描述手指屈曲；腕 roll 交给手臂求解器，不得用 override 姿势覆盖手骨。

### 2.4 跨模型与验收

- **MUST** 在 VRM0（雪团）与 VRM1（冉卡露丽/菲比）三模型上验收；至少覆盖正面 + 侧面。
- **MUST** 用世界坐标采样验证落点（肩/肘/腕/掌心法线），不能只凭正面截图。
- **MUST** 新动作提交包含：单测 + golden（模型族）+ 三模型截图 + degraded 兜底。
- **MUST** 道具挂载用 raw 骨、求解用 normalized 骨，不得混用。

### 2.5 坐标系与持物（v6.6）

- **MUST** 躯干俯仰/侧倾只通过 `applyPose` 的 `Skeleton.rigFrame` 归一；姿势数据按「+x = 角色前倾、+z = 角色左侧倾」的统一语义书写，禁止按单个模型反推符号。
- **MUST** 新增手持道具先登记 `PROP_GRIPS`（手臂意图 + 手型），再在 `prop-manifest.ts` 挂 `pose.hold-*`；禁止复用 `pose.prop-hold` 表达具体握持。
- **MUST** 持物手型只写手指，不写 `Hand` 骨；腕 roll 由 `solveArm` 的 `palm` 意图决定，掌心法线用世界方向验收。
- **MUST** 直接预览/单姿势播放与动作采样共用 `pose.arms`（由 `POSE_ARM_INTENTS` 注册生成）；欧拉手臂只能作为无意图姿势的兜底，禁止让预览与动作走两套手臂方向。
- **MUST** 弯膝/坐姿若没有 root 下沉或 seat 锚点，不得作为独立预览姿势暴露。

### 2.6 语义归属（v6.6 M5）

- **MUST** 把「纯数据语义」放 `@wbfm/motion`：手臂意图常量、`POSE_ARM_INTENTS`、`PoseDefinition.arms`、持物 grip 表；web 只保留「怎么算」的 three.js 实现。
- **MUST** 新增/修改姿势时改 `packages/motion/src/poses/semantics/`，不要回到 web 的 `animation/arms/` 补坐标；该目录已删除。
- **MUST NOT** 在带 `arms` 的姿势里写 `upperArm/lowerArm/hand` 欧拉兜底——`withArmSemantics` 会在导出时剥掉，写了也不生效。
- **MUST** 保持 `@wbfm/motion` 无 three.js 依赖；求解器、`rigFrame`、资产锚点偏移不得上移。
- **MUST** 新增 L1 姿势时决定是否进入 `PREVIEW_POSES`；需要 seat/root/道具才能站住的姿势不得进入，内部过渡帧也不得进入。
- **MUST** 判断轨道是否覆盖某个骨骼组时用 `maskIncludes(mask, 'leftArm')`；`isBoneInMask` 只接受单骨骼名，传组名会恒为 false。

### 2.7 道具实例与场景组（v6.10）

- **MUST** 场景道具落点表按**实例键**（`StagePropPlacement.id`）维护，资产 id 只用于查 manifest（`placementPropId()`）；同一资产多件时由 `SceneSetItem.key` 指定实例键。
- **MUST** 同一 GLB 模板挂多个场景实例时先 `clone(true)` 再写 transform/name，禁止让两件实例共用同一个 `THREE.Object3D`（[pitfalls #57](./pitfalls.md)）。
- **MUST** 场景组新增/修改后过 `validateSceneSet`（道具已登记且为 stage、实例键唯一、seat 合法）；落点只在 `scene/scene-sets.ts` 维护。
- **MUST** 舞台 `scene` cue 按 `actorSlot` 下发到对应演员控制器，未登记场景组进降级清单（`scene`），不得静默吞掉。
- **MUST** 道具契约类型放 `prop-spec.ts`；`prop-manifest.ts` 只做转发，禁止注册表反向从 manifest 导入类型（[pitfalls #58](./pitfalls.md)）。

### 2.8 表演缩放（v6.11）

- **MUST** 缩放只通过 `scale` cue（body 轨）表达；舞台走布局覆盖、桌宠走模型倍率，同一演员同一时刻只允许一种主动缩放。
- **MUST** 布局高度是「基础 × 聚焦 × 画面缩放 × 剧本覆盖」的合成值；滚轮/拖拽只写基础 scale，反推时必须除掉剧本覆盖（[pitfalls #59](./pitfalls.md)）。
- **MUST** 放大时优先保证头顶不出画（中心下移），不得为了塞下脚而裁头；非等比形变明确不做。
- **MUST** 桌宠模型倍率限制在 0.6–1.3，更大尺寸走舞台布局；根节点 scale 的唯一写者是 `VrmSquash`，取景只提供基准（[pitfalls #60](./pitfalls.md)）。
- **MUST** 场景结束/被取消时按 `returnOnEnd`（缺省 true）回落；换场/重播统一回 1，长跑不得残留巨人状态。

### 2.9 舞台站姿所有权（v6.11.1）

- **MUST** 把舞台固定站姿视为 base 级 claim：行为轨道声明了腿脚（`leftLeg / rightLeg`）时让位，不写也不复位；行为结束后下一帧自动恢复。
- **MUST** 新增舞台行为时检查它的 mask 是否含腿脚，而不是继续收缩白名单；会改常驻状态或依赖外部交互的行为（idle/sleep/face-away/lifted/land）仍禁止上台。
- **MUST** 站姿与行为的冲突在帧台账可见（`base:stage-stance` claim），不允许静默覆盖（[pitfalls #61](./pitfalls.md)）。

### 2.10 客串与严格 actor 映射（v6.12）

- **MUST** 客串先在 `scene.guests` 声明（≤2），再在 `cast` 用 `guest:<id>` 引用；未声明/未引用/时间窗非法在 schema 层整条拒绝。
- **MUST** 剧本 cue 的 `actor` 走 `actorSlotStrict`：未知 actor 拒绝该 cue 并计入 `degraded(actor)`，禁止回落主角。
- **MUST** 客串随 cast 预载、入场前以 `opacity: 0` + 入场尺寸隐藏；入场/退场复用布局缩放通道，不得为客串另起动画系统或二次加载模型。
- **MUST** 新增/删除 `StageSlot` 时同步所有 `Record<StageSlot, …>` 与 `StageSlotKey` 表（[pitfalls #62](./pitfalls.md)）。

## 3. MUST NOT（禁止）

- 禁止用模型专属欧拉补偿常量「治好一个模型、弄坏另一个」；
- 禁止逐动作手写掌心朝向补丁；掌心必须由意图声明并统一求解；
- 禁止在动作层用 `if (modelId)` 分支改骨骼；
- 禁止静默吞掉缺失动作/缺失意图；
- 禁止在手臂求解后用未登记的写者改上臂而不重滚腕；
- 禁止把 scene 道具挂到 `vrm.scene`（会随呼吸/拎起浮动）。

## 4. PR 检查清单

- [ ] 新 `pose.*` 是否登记意图/执行器，或进入白名单？
- [ ] 手臂意图/grip 是否写在 `packages/motion/src/poses/semantics/`，而不是 web？
- [ ] `applyMotion` 路径是否命中执行器/意图，过渡段是否覆盖？
- [ ] 肘角、腕偏、掌心法线是否有单测/采样断言？
- [ ] 三模型正面/侧面截图是否归档？
- [ ] 是否会计入 degraded，调试面可见？
- [ ] 是否更新 `pitfalls.md` / `changelog.md`？
- [ ] `pnpm check`、`pnpm test:unit`、定向 E2E 是否全绿？

## 5. 例外流程

确需例外（如手部 fidget 只写手指）时：

1. 在 `POSE_ARM_INTENTS` 白名单或规范附录登记；
2. 写明原因、影响范围、到期版本；
3. 补一条降级/回归测试，防止后续被误判为遗漏。

## 6. 代码落点

| 内容 | 位置 |
|---|---|
| 手臂意图 | `packages/motion/src/poses/semantics/intents.ts` |
| 持物 grip | `packages/motion/src/poses/semantics/grips.ts` |
| 姿势语义注册（附加 arms / 剥欧拉） | `packages/motion/src/poses/semantics/registry.ts` |
| 姿势定义 | `packages/motion/src/poses/*.ts` |
| 姿势 rig 归一 | `apps/web/src/features/avatar/animation/{skeleton,pose}.ts` |
| 姿势 → 意图 | `packages/motion/src/poses/semantics/pose-intents.ts` |
| 动作 → 意图 | `apps/web/src/features/avatar/animation/arms/motion-intent.ts` |
| 世界方向求解 | `apps/web/src/features/avatar/animation/arms/solver.ts` |
| 姿势执行器 | `apps/web/src/features/avatar/animation/adapters/vrm-executors.ts` |
| 动作采样 | `apps/web/src/features/avatar/animation/adapters/vrm.ts` |
| 行为组合 | `apps/web/src/features/avatar/animation/{composer.ts,adapters/vrm-compose.ts}` |
| 组合约束 | `apps/web/src/features/avatar/animation/constraints/index.ts` |
| 道具契约类型 | `apps/web/src/features/avatar/vrm/props/prop-spec.ts` |
| 道具注册数据 | `apps/web/src/features/avatar/vrm/props/prop-registry{,-stage}.ts` |
| 道具加载与落点 | `apps/web/src/features/avatar/vrm/props/{prop-asset,vrm-prop-layer}.ts` |
| 场景组与落点 | `apps/web/src/features/avatar/vrm/props/scene/scene-sets.ts` |
| 剧本场景 cue 执行 | `apps/web/src/features/avatar/script/adapters/scene-cues.ts` |
| 舞台 scene cue 状态 | `apps/web/src/features/stage/script/cues/use-stage-scene-cues.ts` |
| 舞台 scale cue 状态 | `apps/web/src/features/stage/script/cues/use-stage-scale-cues.ts` |
| 舞台布局缩放 | `apps/web/src/features/stage/stage-layout.ts` |
| 桌宠模型缩放 | `apps/web/src/features/avatar/vrm/overlay/vrm-squash.ts` |
| 客串排期与隐显 | `apps/web/src/features/stage/script/cues/{guest-phases,use-stage-guests}.ts` |
| 客串 cast 映射 | `apps/web/src/features/stage/script/script-cast.ts` |
| 避坑记录 | `docs/wiki/motion-library/pitfalls.md` |

场景组约定：整组进场的落点只在 `scene-sets.ts` 维护，presence / 剧本 cue / 舞台三个入口都读 `scenePlacements()`，不允许在各自模块里重写坐标；新增场景组必须过 `validateSceneSet` 并补一条行为映射或剧本用例。

## 7. 验证命令

```powershell
pnpm --filter @wbfm/web exec vitest run src/features/avatar/animation
pnpm --filter @wbfm/shared exec vitest run src/schemas/script
pnpm check
pnpm test:unit
pnpm --filter @wbfm/web exec playwright test stage-script-v60.spec.ts stage-v19.spec.ts
```
