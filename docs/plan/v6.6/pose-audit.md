# v6.6 姿势与动作真机巡检记录

- 日期：2026-12-03
- 范围：`/pet` 桌宠窗口（`__vrmDebug` / `__petDebug` 调试桥）
- 样本：62 个姿势 + 39 个动作 + 15 个行为，共 116 项
- 方法：每项前重置睡醒/转身/座位/行为/预览，`skeleton.reset()` + `captureFrame()` 回中立，等 idle 稳定后单项播放；抓取骨骼世界坐标与截图，再用固定规则筛查。

## 1. 自动指标

每项记录：hips/head/hands/elbows/knees/feet 世界坐标、肘/膝夹角、躯干前倾角、双手间距；规则筛查：

- 肘角 < 3° 或 > 155°
- 膝角 < 3° 或 > 179°
- 脚低于地面或高于髋部
- 手在躯干体积内、手在身后、手高于头
- 躯干前倾 > 50° 或后仰 > 20°

116 项中仅 `pose.lean-desk` 触发“脚高于髋部”；其余指标正常。视觉复核另发现两处语义错误（抱臂、护头）。

## 2. 异常与修复

### 2.1 抱臂变成双手叉腰（`pose.stance-arms-crossed` / `motion.arms-crossed`）

- 现象：预览与动作里双手落在胯部，像叉腰，不是抱臂。
- 根因：
  - 单姿势预览只走欧拉兜底，没有使用 `POSE_ARM_INTENTS`；该姿势的欧拉手臂本来就把手放在胯部。
  - 意图表里的 `stance-arms-crossed` 前臂几乎朝下，即使应用也只会到胯部。
- 修复：
  - 新增 `CROSSED_ARMS`：上臂外张到胸侧、前臂横向内收、掌心朝下。
  - `VrmAnimationRuntime.applyPose` 在没有执行器时应用 `POSE_ARM_INTENTS`，让预览与动作采样共用同一张意图表。
- 复测：双手 y≈1.06（髋 0.80），肘部在体侧外张，前臂在胸前交叠。

### 2.2 护头变成双手叉腰（`pose.react-guard-head`）

- 现象：预览里双手在胯部，没有护头。
- 根因：该姿势只有欧拉手臂，没有执行器/意图；欧拉 z 在 VRM0 上把前臂转向下，手落到胯部。
- 修复：新增 `GUARD_HEAD` 意图并登记到 `POSE_ARM_INTENTS`；配合 2.1 的预览意图直出。
- 复测：双手 y≈1.43，头 1.30，手在头两侧、掌心朝内。

### 2.3 撑桌姿势整体悬空（`pose.lean-desk`）

- 现象：双脚抬到髋部以上，人悬在空中。
- 根因：`LEAN_DESK` 自带膝弯（upper 0.06 / lower -0.2），但没有 root 下沉；独立预览时腿弯把脚抬起来。躯干归一后弯膝方向更明显。
- 修复：`LEAN_DESK` 双腿只回正（`{}`），不弯膝；撑桌的前倾与手部前伸仍由躯干/手臂意图负责。
- 复测：脚 y≈0.26（髋 0.80），双脚落地；双手前伸 z≈0.36。
- 连带：`behavior.work-focus` 的 golden 快照更新（腿部不再弯膝），其余行为快照未变。

### 2.4 待机像僵尸：实际是 presence 的「伏案工作」

- 现象：空闲时她双臂前伸、头发盖住脸，像僵尸。
- 定位：不是 idle，而是 `behavior.work-focus`（伏案工作）；presence 在 agent working / 用户连续输入时播放。姿势为 `pose.lean-desk`：低头 0.8 + 双臂外张，头发把脸完全遮住。
- 修复：躯干前倾 0.42→0.3；颈/头回正并略抬（neck 0、head -0.15）；`look down` 0.8→0.1；双手收窄到键盘宽度并抬到桌面高度（y≈0.99、间距≈0.23m）。
- 复测：脸露出、双手在腰前桌面高度，不再像僵尸。
- 说明：agent 仍在工作或用户仍在输入时，work-focus 持续是预期行为；本次手动 `stopBehavior('behavior.work-focus')` 可正常退出，`moment.work-rest` 场景也能正常走完并停在 `behavior.wake`→null，未确认代码级泄漏。



- 新增 `apps/web/src/features/avatar/animation/__tests__/audit/pose-intent-audit.test.ts`：
  - 抱臂：手在胸前、肘外张；
  - 护头：手在头侧；
  - 撑桌：脚在髋下且与站姿基线相差 < 0.12m。
- `golden.test.ts` 仅 `behavior.work-focus` 更新 1 条快照。
- `pnpm check`、avatar 全量、`pnpm test` 全绿（见 v6.6 tasks）。

## 5. 已知限制（本轮未修，记录在案）

1. 坐/跪/蹲类姿势（`sit-sill`、`sit-desk`、`sit-cross-legged`、`sit-floor`、`kneel`、`crouch`）需要 seat 锚点或 root 下沉；单独在预览菜单播放会悬空/高度不对。脚本 cue 与行为里有 root/seat 时正常。
2. 动效内容菜单会把 91 个姿势全部列出（含手型、内部姿势、坐姿）；建议后续加 `preview` 白名单，只暴露自包含的预览姿势。
3. `behavior.lifted` / `behavior.sleep` 的抬升与闭眼幅度偏克制，未判为异常；如需更明显可另开需求。

## 6. 复现入口

- 桌宠页：`http://127.0.0.1:42337/pet?model=vrm%3Abuiltin%3Arankaluli`
- 调试桥：`window.__vrmDebug.controller`、`window.__petDebug`
- 单项复现：`controller.playPose(id, 3000)`；行为：`controller.playBehaviorNow(id)`
- 重置：`setSleeping(false)` / `setFaceAway(false)` / `setSeat(null)` / `stopBehavior(undefined, true)` / `previewPose.clear()` / `skeleton.reset()`

## 7. 结论

- 本轮确认并修复 4 个真实异常：抱臂、护头、撑桌悬空、伏案僵尸感；同时补上「预览与动作共用意图表」这一系统性缺口。
- 其余 113 项在自动指标与视觉抽查中未发现新的反关节、穿模、手在身后或躯干过度弯折。
- 坐/跪/蹲的独立预览高度问题属于 seat/root 组合问题，留待后续版本。

## 8. M5 收归后复测（2026-12-03）

- 语义层搬入 `packages/motion/src/poses/semantics/` 后，用同一套调试桥复测抱臂/护头/撑桌/鞠躬/伏案与杯/花持物：
  - `pose.stance-arms-crossed`：双手 y≈1.08（髋 0.82）、肘在体侧外张，与 2.1 一致；
  - `pose.react-guard-head`：双手 y≈1.43、头 1.30，与 2.2 一致；
  - `pose.lean-desk`：双脚落地（y≈0.04）、双手前伸 z≈-0.42（模型空间），与 2.3 一致；
  - `behavior.work-focus`：头部前倾幅度与 2.4 一致，脸可见；
  - 持物：杯托竖直、花握拳握柄，与 M1 验收一致。
- `state().armIntent` 全部为 `null`（无缺失意图）。
- `/stage?stage=play` 三个模型加载并起播「茶歇开场」，无新增运行时报错。
- 结论：收归只改语义归属，不改数值与观感；三条路径（预览 / 动作 / 行为）已同源。
