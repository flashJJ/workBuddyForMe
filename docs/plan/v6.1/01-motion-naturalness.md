# 动作自然度：根因与修复草案

> 关联：[README.md](./README.md) · 设计规范：[standards.md](../../wiki/motion-library/standards.md) · v3.0 经验：[13-human-pose-reference.md](../archive/v3/v3.0/pet-engine/13-human-pose-reference.md)、[progress-log.md](../archive/v3/v3.0/progress-log.md)

## 1. 现象与复现

- 剧场 `show.dialogue.sample`、`show.skit.sample`、`show.song.sample` 中，角色手臂/手掌出现：
  - 整理衣角时双手抬到肩侧外张，而不是落在腰前衣摆；
  - 托腮/思考时上臂路径穿过胸口或手背贴脸；
  - 鼓掌、摊手、敬礼的肘部朝向不固定，换个模型就变形；
  - 靠近说话时手/手腕与躯干、头发互相穿插。
- 复现方式（本地）：
  1. `WBFM_MOCK_AI=1` 启动 web dev；
  2. 打开 `/stage?stage=script&scene=show.dialogue.sample`；
  3. 监听 `stage-actor-*` 的 `data-motion-cue`，在 `motion:think / tidy-hem / palm-up` 帧截图；
  4. 换 `show.skit.sample` 复核三席。
- 实测帧：`motion.tidy-hem` 在冉卡露丽上双臂抬到肩高、掌心向外；雪团的托腮动作手部落点也偏离下巴。

## 2. 当前管线

```mermaid
%%{init: {"themeVariables": {"fontSize": "14px"}, "flowchart": {"wrappingWidth": 600, "htmlLabels": false, "nodeSpacing": 30, "rankSpacing": 30}}}%%
flowchart LR
  S["Scene motion cue"] --> O["VrmScriptMotionOverlay.play"]
  O --> A["applyMotion(id, elapsedMs, weight)"]
  A --> K["sampleMotion + blendPoses（关键帧欧拉姿势）"]
  K --> E["applyPose(skeleton, pose) —— 欧拉写 normalized bone"]
  K --> I["applyMotionArmIntent —— 仅当首尾姿势都已登记意图"]
  R["relaxArms / 待机层"] --> W["每帧先写垂臂"]
  E --> W2["剧本动作最后写，覆盖手臂"]
  I --> W2
```

关键文件：

| 环节 | 文件 |
|---|---|
| 剧本动作层 | `apps/web/src/features/avatar/vrm/overlay/script-motion/vrm-script-motion.ts` |
| 动作采样与应用 | `apps/web/src/features/avatar/animation/adapters/vrm.ts`（`applyMotion`） |
| 手臂意图表 | `apps/web/src/features/avatar/animation/arms/pose-intents.ts` |
| 意图 → 世界方向求解 | `apps/web/src/features/avatar/animation/arms/motion-intent.ts`、`solver.ts` |
| 表演姿势数据 | `packages/motion/src/poses/perform/{upper,social}.ts` |
| 旧版经验 | `docs/plan/archive/v3/v3.0/progress-log.md`（react-flinch 欧拉漂移） |

## 3. 根因

### R1 欧拉角直接写 normalized bone（主因）

`applyMotion` 采样关键帧后调用通用 `applyPose(skeleton, pose)`，把姿势里的 `x/y/z` 直接写到 VRM normalized bone。不同模型（VRM0/VRM1、不同绑定商）的 rest 朝向和镜像约定不同，同一组欧拉角会解出不同的世界手臂方向。v3.0 已经踩过同类问题：

> 点击反应（react-flinch）重做：欧拉左乘偏移在不同模型/重载下方向会漂移（曾把手摆到身后），且欧拉插值会经过“手臂水平”的中间态。改为世界方向执行器，由 `aimBone` 直接求解。

### R2 表演/社交姿势没有手臂意图

`POSE_ARM_INTENTS` 目前只登记：

- `pose.arms-hang / gesture-hang / idle-body`
- `pose.stance-hands-front / hands-pocket / arms-crossed`
- `pose.shy`

而剧场高频使用的以下姿势全部缺意图，只能走欧拉：

`pose.palm-up`、`pose.clap`、`pose.clap-open`、`pose.tidy-hem`、`pose.point-left/right/front`、`pose.watch`、`pose.write`、`pose.strum`、`pose.salute`、`pose.cover-mouth`、`pose.offer-hand`、`pose.chin-rest`、`pose.yawn`、`pose.eat-*`、`pose.hug`。

### R3 `applyMotion` 绕过姿势执行器

`applyPose(id)` 会优先命中 `POSE_EXECUTORS`（世界方向执行器），但 `applyMotion` 在采样后直接用通用 `applyPose(skeleton, pose)`；`POSE_EXECUTORS` 只在 `applyPose(id)` 或 `TRANSITION_EXECUTORS` 时生效。因此即使是已写执行器的 `pose.chin-rest`，经 `motion.think` 播放时仍退回欧拉。

### R4 首尾意图必须同时存在

`applyMotionArmIntent` 里：

```ts
const from = POSE_ARM_INTENTS[sample.from];
const to = POSE_ARM_INTENTS[sample.to];
if (!from || !to) return;
```

只要关键帧一端缺失意图，整段动作就完全不接管手臂；`pose.idle-body`（有意图）→ `pose.palm-up`（无意图）正好命中该分支。

### R5 约束只校验单轴

`constraints` 只按单轴舒适范围检查，组合后的肘部朝向、掌心法线、腕偏与穿模没有校验；即使单轴都合法，组合也可能反关节。

## 4. 修复设计

### D1 补齐世界方向手臂意图（M1）

为每个表演/社交姿势声明 `upper / lower / palm` 三元组，数值以「目标世界方向」而非欧拉角表达：

| 姿势 | 手部落点 | 掌心 |
|---|---|---|
| `pose.palm-up` | 胸前两侧、肘下沉 | 向上 |
| `pose.clap` / `clap-open` | 胸前中线合掌/分开 | 相对 |
| `pose.tidy-hem` | 腰前衣摆两侧 | 向下偏内 |
| `pose.point-*` | 肩高前伸、食指方向 | 向下 |
| `pose.watch` | 左腕抬到胸前 | 向上偏内 |
| `pose.write` / `strum` | 身前桌面/琴身 | 向下 |
| `pose.salute` / `cover-mouth` / `offer-hand` | 头侧/口前/前伸 | 按语义 |
| `pose.chin-rest` / `yawn` / `eat-*` | 复用已有执行器意图 | 已有 |

优先复用 `arms/intents.ts` 中的 `HANG / PALM_UP / EAT_HOLD` 等常量，避免散落新数值。

### D2 动作采样执行器化（M2）

在 `applyMotion` 中：

1. 采样得到 `sample.from / sample.to / sample.t`；
2. 若目标姿势在 `POSE_EXECUTORS`：按 `sample.t` 调用执行器（权重 `weight`），跳过欧拉手臂写入；
3. 若首尾都有 `POSE_ARM_INTENTS`：走 `lerpIntent + solveArmPair`（现有逻辑）；
4. 其他情况：保留欧拉路径，但记录 `degraded` 计数，便于在 HUD 暴露；
5. 保证手臂只有一个最后写者，避免 `relaxArms` 与动作叠加。

### D3 过渡与中断

- 动作进入/退出统一以 `pose.arms-hang` 为锚点；
- 过渡段同样走世界方向插值，禁止欧拉 slerp 经过「手臂水平」中间态；
- `sequence` 的步骤切换复用同一过渡逻辑。

### D4 校验与回归（M3）

- 扩展 `validatePoses`：组合姿态检查肘角范围、上臂方向与躯干夹角、掌心法线、腕偏；
- golden 快照按模型族记录关键骨骼世界方向（左/右各一份）；
- 审计脚本输出 `pose → 肩/肘/腕世界坐标 + 掌心法线` 表，三模型对比。

## 5. 任务拆分

| 任务 | 内容 | 文件 | 验收 |
|---|---|---|---|
| T0.1 | 三模型动作审计脚本：逐帧读 `__vrmDebug` 骨骼世界坐标 | `scripts/avatar/audit-arms.mjs`（新增） | 输出基线表；可复跑 |
| T0.2 | 问题清单与度量阈值 | 本文档附录 | 每个动作有 PASS/FAIL |
| T1.1 | `pose.palm-up / clap / clap-open / tidy-hem` 意图 | `arms/pose-intents.ts` | 单测 + 三模型截图 |
| T1.2 | `pose.point-* / watch / write / strum / salute` 意图 | 同上 | 同上 |
| T1.3 | `pose.cover-mouth / offer-hand / chin-rest / yawn / eat-*` 意图 | 同上 + 执行器复用 | 同上 |
| T2.1 | `applyMotion` 执行器感知 | `animation/adapters/vrm.ts` | 采样命中执行器；无双重写入 |
| T2.2 | 过渡/中断走世界方向插值 | `motion-intent.ts`、`solver.ts` | 无反向肘；首尾回垂臂 |
| T2.3 | 降级计数接入 HUD | `script-stage-layer.tsx` / debug | 缺失意图可见 |
| T3.1 | 组合姿态校验 | `animation/constraints/index.ts` | 超限姿势被拒绝 |
| T3.2 | golden 快照 | `animation/__tests__/` | 左右/模型族快照 |
| T4.1 | 三模型 × 3 场景真机截图 | `docs/plan/v6.1/` 记录 | 审计表全 PASS |
| T4.2 | E2E 与性能回归 | 现有 11 条 + 舞台内存 | 全绿、无新增常驻画布 |

## 6. 风险与对策

| 风险 | 对策 |
|---|---|
| 意图数值仍依赖模型 | 意图是世界方向，不是欧拉；跨模型只需校验落点，不重写数值 |
| 执行器与姿态混合写手臂冲突 | 明确「最后写者」顺序；动作层优先，待机层让位 |
| 过渡段仍出现中间态 | 首尾锚点统一 `pose.arms-hang`；过渡按方向插值 |
| 新动作遗漏意图 | 降级计数 + CI 校验：表演姿势必须有意图或显式白名单 |
| 资产/道具工作量大 | 先修动作，再按 L1–L4 并行推进 |

## 7. 验证记录（2026-11-30，plan/v6.1）

| 项 | 结果 |
|---|---|
| `pnpm check` | 通过（typecheck / lint / 行数 / 结构 / 循环 / 资产等门禁全绿） |
| `pnpm test:unit` | 17/17 任务通过；web 367 文件、1774 用例 |
| 定向 E2E | `stage-script-v60` + `pet-journal-v60` + `stage-v19` 共 11 条通过 |
| 真机舞台截图 | `motion.tidy-hem` 双手落在髋前/大腿侧（此前抬到肩侧）；`motion.think` 手在脸侧、肘朝下 |
| 三场景截图 | `dialogue / song / skit` 各关键节点已入档（song 挥手、skit 道具递接状态） |
| 三场景录屏 | dialogue / skit 道具与递接 / song 持麦与收麦共 5 段入档（见 §7.4） |
| M4 收口回归 | 2026-12-01 复跑 `stage-script-v60` + `pet-journal-v60` 共 5 条 E2E 全绿（3.0m） |
| 降级清单 | HUD 按 `id ×次数 · 原因` 展示；`song / dance / skit` 真机降级均为 0 |

![整理衣角：双手落在髋前](./assets/stage-tidy-hem-2026-11-30.png)

![托腮：手在脸侧、肘朝下](./assets/stage-think-2026-11-30.png)

### 7.1 三模型手臂审计（T0.1/T0.2）

`pnpm check:arms` 在 Node 里用三份真实 VRM 重建 normalized rig（与 three-vrm 同口径：绑定世界坐标 + 单位旋转），直接跑运行时 `applyMotion`，对 16 个关键动作 × 雪团 / 冉卡露丽 / 菲比输出 PASS 表：

- 判定项：肘屈曲、手相对肩/髋高度、看表前臂上折、合掌双手间距、脸前动作的指尖到头骨距离、垂臂侧是否回髋；
- 审计过程回修的内容问题：

| 动作 | 审计发现 | 修复 |
|---|---|---|
| `pose.clap` | 双手间距 1.8 肩宽，根本合不上 | 小臂向前内收，合掌间距 0.12–0.19 肩宽 |
| `pose.clap-open` | 双手拉开 2.3 肩宽，超出「拍手间隙」 | 收窄到 1.1 肩宽 |
| `pose.salute` | 指尖距头 0.55 臂长、肘屈 158° | 上臂抬平到肩侧，肘屈 139°，指尖距头 0.32 臂长 |
| `pose.cover-mouth` | 手在脸前约 25cm（指尖距头 0.92 臂长） | 上臂/小臂改为竖直上折，指尖距头 0.25 臂长 |
| `pose.chin-rest` | 掌心法线近似平行前臂，滚腕投影退化 | 掌心改为朝向面部（上一轮已修） |

> 实现说明：T0.1 原计划独立 `.mjs`，实际复用运行时模块写成 vitest 审计（`apps/web/.../__tests__/audit/`），
> 避免脚本与运行时两份几何实现漂移；`pnpm check:arms` 可本地复跑，也随 `pnpm test:unit` 常驻。

### 7.2 song / skit 场景截图（2026-11-30）

![歌曲：左手挥手](./assets/stage-song-2026-11-30.png)

![歌曲：害羞（`motion.shy` 放行后）](./assets/stage-song-shy-2026-11-30.png)

![小品：递出茶杯（3D 道具未渲染，仅状态文本）](./assets/stage-skit-2026-11-30.png)

- `song`：单人抬臂/挥手自然；原先 HUD 的「4 个动作降级」来自 `motion.shy` 不在舞台白名单，
  放行后真机复核降级清零，害羞动作双手交叠身前、无穿模。
- `skit`：三席同台站姿与垂臂自然；模板本身没有 motion cue，`hold/use/give` 目前只更新道具状态文本，
  3D 道具属 L1 未渲染，因此递接动作暂无手臂配合。
- `dance`：序列里的 `motion.stomp` 与 `motion.side-stretch` 已放行，侧伸展补齐手臂意图后
  左臂上举、右臂垂在体侧，真机降级清单为空。

![舞蹈：侧伸展（左臂上举、右臂垂下）](./assets/stage-dance-2026-11-30.png)

> 截图均来自 headless Chrome 软件渲染的舞台模式（`stage=script&scene=show.song/skit/dance.sample`）。

### 7.3 3D 道具层（L1，2026-11-30）

![小品：茶桌出现在雪团右前方，茶杯握在右手](./assets/stage-skit-props-2026-11-30.png)

![小品：give 后茶杯换到冉卡露丽手上](./assets/stage-skit-give-2026-11-30.png)

![歌曲：麦克风随右手（hold/use 期间）](./assets/stage-song-mic-2026-11-30.png)

![歌曲：put-away 后麦克风收起](./assets/stage-song-putaway-2026-11-30.png)

- `prop` cue 已由 `resolvePropCue` 拆成「槽位 + 动作」交给各槽 VRM 控制器；Live2D 仍只更新 HUD。
- skit：0.06 出桌、0.08 拿杯（`pair.base` 先出承托件）、0.12 use、0.38 give 换手、0.94 收桌，均与 HUD 同步。
- song：0s hold、约 2.5s use、约 70.8s put-away；期间麦克风跟随右手，收起后画面无残留。
- 桌面按 manifest `position [0.34, 0, 0.18]` 放在角色右前方（相机在 +Z，正值朝观众）。
- 已知限制：三席各自一套渲染场景，桌面只在施予者场景内；`place` 的落点参数尚未消费；手持道具只挂右手。

### 7.4 三场景关键动作录屏（M4/T4.1，2026-12-01）

录屏由 Playwright 在 dev 舞台（`WBFM_MOCK_AI=1`，1280×720）录制，按 HUD 事件
（`道具 · 使用 / 递出 / 收起 teacup|microphone`）对齐时间轴后用 ffmpeg 裁成 H.264 片段：

| 场景 | 录屏 | 时长 | 覆盖内容 |
|---|---|---|---|
| dialogue | [stage-dialogue-2026-12-01.mp4](./assets/recordings/stage-dialogue-2026-12-01.mp4) | 22s | 开场全景、前两句台词与说话人聚焦（雪团 + 冉卡露丽同台） |
| skit 道具 | [stage-skit-props-2026-12-01.mp4](./assets/recordings/stage-skit-props-2026-12-01.mp4) | 8s | 茶桌出现、`hold/use teacup`，茶杯在右手且随手臂移动 |
| skit 递接 | [stage-skit-give-2026-12-01.mp4](./assets/recordings/stage-skit-give-2026-12-01.mp4) | 8s | 0.38 处 `give`：茶杯从雪团换到冉卡露丽右手 |
| song 持麦 | [stage-song-mic-2026-12-01.mp4](./assets/recordings/stage-song-mic-2026-12-01.mp4) | 9s | `hold/use microphone`，麦克风跟随右手、无手臂穿模 |
| song 收麦 | [stage-song-putaway-2026-12-01.mp4](./assets/recordings/stage-song-putaway-2026-12-01.mp4) | 3.5s | 70.8s `put-away` 后麦克风消失，收手回垂臂 |

- cast 覆盖按内置样例固定（dialogue 两席、skit 三席、song 单主唱），三模型合计入镜；
  逐模型的手臂几何判定仍以 `pnpm check:arms` 的 16 动作 × 3 模型审计为准。
- 录屏为 headless Chromium 软件渲染，`song` 片段出现过一次「持续卡顿，已自动切换省电档（44.2ms）」
  提示；这是无 GPU 环境的帧耗告警，不影响动作与道具判定。


