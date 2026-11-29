# v6.0 现状盘点：表演能力到底缺在哪

> 目的：把「感觉不够丰富」拆成可核对的清单。数据来自当前代码，不估算。

## 1. 动作与姿势

### 1.1 姿势（Pose）

- 注册表：`packages/motion/src/poses/index.ts`，62 条显式条目 + `HAND_POSES` 8 条手型。
- 分模块：`arms` / `daily` / `hands` / `head` / `legs` / `lift` / `posture` / `react` / `sitting` / `torso` / `variant-samples`。
- 已有语义：站/坐/蹲/跪、叉腰、托腮、抱臂、手插兜、踮脚、靠墙、伸懒腰、害羞、生气、触摸反应 6 种、进食 3 段、挥手 3 段。
- 变体：`PoseVariant` 支持同一姿势的细微差异样本，运行时按 hold 周期随机切换（见 `contracts.ts`）。

结论：**静态姿势数量够用，缺的是「姿势 → 姿势」的过渡设计**。变体只解决同姿势抖动，不解决换姿势时的自然衔接。

### 1.2 动作（Motion）

- 注册表：`packages/motion/src/motions/index.ts`，23 条：点头、歪头、瞥视、手部小动作（左右）、站姿摇摆、惊吓、连续点头、摇头、四处看、挥手、害羞、伸懒腰、跺脚、咬一口、手在前/插兜/抱臂/靠墙/踮脚、鞠躬、打哈欠、拥抱。
- 结构：`MotionDefinition` = `durationMs` + `keys`（时间点 → 姿势），没有方向、位移、道具通道。
- 组合：由 `composer.ts` 按骨骼 mask + priority 叠加，解决的是「多轨同时写同一帧」，不是「动作 A 播完接动作 B」。

结论：**动作是单发的关键帧片段，没有段落/连招概念**；23 条覆盖日常反应，覆盖不了「表演」。

### 1.3 行为（Behavior）

- 注册表：`packages/motion/src/behaviors/index.ts`，15 条：idle、sleep、face-away、lifted、land、head-pat、eat-rice、work-focus、wake、scold-fat、bow、hands-on-hips、chin-rest、yawn、hug。
- 结构：`enter` / `loop` / `exit` 三阶段，每阶段是若干 track（pose / motion / root / expression / look / morph）。
- 这是唯一已经具备「阶段化组合」的层，但只用于状态（待机、睡觉、被拎起），没有暴露给剧本。

结论：**阶段化组合的能力存在，但没有成为表演原语**。剧本里只能发单条 `behavior`，无法编排「鞠躬 → 停顿 → 抬头」。

### 1.4 导入动作（VRMA）

- `vrm-motion-loader.ts`：动作池 = 内置 `daiji.vrma` + 用户导入（`/api/motions`）。
- `motion-segments.ts`（v2.2）：同 `entryKey` 的 clip 聚合成条目，含 `a_start / b_loop / c_end / single` 四段，播放层据此调度三段；还带 `mood` 与 `minRelationshipLevel` 门槛。
- `scripts/motion/bvh-to-vrma.mjs`：BVH → VRMA 的离线转换脚本已存在。

结论：**资产管线的基础在**，但四段调度只服务于待机/动作池，剧本 cue 仍只能发 `motion:<file>.vrma` 单条，且生成器被明令禁止使用。

## 2. 道具

- 注册表：`vrm/props/prop-manifest.ts`，8 个：`teacup` `bowl` `book` `phone` `flower`（手持）、`table` `cushion` `lamp`（场景）。
- 道具动画：`prop-animation.ts` 只定义 `pour`（倒）与 `flip`（翻页）两种，按 id 采样帧。
- 挂载：手持挂 `rightHand` raw bone，带 `contact / lateral / yaw / scale` 修正；场景道具固定坐标与朝向。
- 操作：剧本只支持 `attach / detach / show / hide` 四种。

结论：**能「拿着」，不能「用」**。没有拿取-使用-放下的语义，没有道具与动作绑定（弹奏、书写、举杯），没有两件道具组合（吉他 + 凳子），也没有递接给别人。

## 3. 剧本与演出

### 3.1 cue 能力

`packages/shared/src/schemas/script/cues.ts` 声明 15 种 cue：

| 类别 | cue | 运行期 |
|---|---|---|
| 表演 | pose / gesture / motion / behavior | 执行 |
| 表达 | expression / look / line / speak / wait | 执行 |
| 道具 | prop（attach/detach/show/hide） | 执行 |
| 保留 | sound / effect / move / emit | **类型保留、运行期忽略**（`M0_IGNORED_CUE_KINDS`） |

手势只有 4 种：`nod / tilt / glanceLeft / glanceRight`；视线 5 种：`camera / pointer / away / up / down`。

结论：**走位、音效、特效、粒子都还没有落地**。这直接解释了「动作都是正面的」：`move` 根本不会执行，镜头与朝向也没有 cue。

### 3.2 舞台与镜头

- 布局：`stage-layout.ts` 用 0..1 百分比坐标，4 个槽位（左/中/右/farRight），聚焦放大 + 非聚焦降饱和，会议布局 2–4 人均布。
- 相机：`vrm-session.ts` 固定 `camera.position.set(0, 1.2, 2.5)`，`vrm-fit.ts` 只做取景适配；没有镜头运动。
- 灯光：HemisphereLight + DirectionalLight 固定两盏，无灯光 cue。
- 多角色：槽位 + 焦点 + 台词，有「谁在说话」，没有「谁看谁、谁走向谁、谁把东西递给谁」。

结论：**舞台是 2D 排布 + 固定机位**，不是 3D 调度。对手戏只能靠台词表达。

### 3.3 手写剧集

`stage/theater/episodes/`：4 部（`late-tea` `morning-drill` `proposal-night` `rainy-wait`），带类型（comedy / slice-of-life / tragedy / mystery）、幕、背景变体、配乐情绪；BGM 与音效由 `use-theater-audio` 播放。

结论：**演出质量靠手写**，4 部的产量支撑不了「每天有新戏」。

## 4. 每日 AI 剧场：链路在，但用户感知不到

| 环节 | 现状 | 用户感知 |
|---|---|---|
| 生成 | 服务端受限提示词 + fail-closed 校验（`generation/service.ts`、`parse.ts`） | — |
| 约束 | 8–80 beat、60–150 秒、至少 3 条台词、道具必须成对、禁 speak/sound/effect/move/emit | 表演只能是「小动作 + 台词」 |
| 状态 | 每日预算、队列、故事线/悬念、主题去重、时事灵感、用户画像 | — |
| 调度 | `schedule.ts`：默认**关闭**，每小时心跳，默认每天 5 场，间隔 ≥30 分钟，勿扰时段跳过 | 大多数用户从没打开过 |
| 播放 | `use-proactive-playback`：只在**桌宠窗口空闲**时 claim 并演出 | 主界面、舞台都看不到 |
| 回看 | 生成日记（journal）有记录，但没有面向用户的「剧场」入口 | 看完即消失 |

结论：**「每天 AI 产生新剧情」其实已经有了，但它被藏在桌宠的空闲逻辑里，且被白名单限制成一段日常小动作**。这是「感觉没有」的真正原因，不是没做。

## 5. 差距清单（按模块）

| 模块 | 现状 | 差距 | 影响 |
|---|---|---|---|
| 动作组合 | 单发 motion + 三阶段 behavior + VRMA 四段（仅动作池） | 缺段落编排、打断规则、方向变体 | 表演像「一个个动作」，不成段 |
| 走位/朝向 | 无（仅升降位移） | 缺 move cue、朝向、站位切换 | 只能正面演，舞台是「站桩」 |
| 镜头/灯光 | 固定机位 + 固定两盏灯 | 缺镜头预设与切换、灯光情绪 | 没有「电影感」，特写/全景无从谈起 |
| 道具 | 8 个、2 个动画、4 种操作 | 缺使用/递接/放置、动作绑定、道具组合 | 道具只是装饰 |
| 手势/表情 | 手势 4、视线 5、表情标签另有一套 | 手势太少，缺指、摊手、鼓掌、比划 | 台词与身体不同步 |
| 演出类型 | 只有「说话 + 小动作」 | 缺唱歌、舞蹈、小品模板 | 表演类型单一 |
| 每日剧场 | 生成完整但默认关、只在桌宠播 | 缺入口、舞台落地、回看、默认策略 | 用户感知不到 |
| 多角色 | 槽位 + 聚焦 + 台词 | 缺对手戏调度（对视、递物、走位交换） | 三席同台仍像轮流独白 |
| 内容资产 | 23 动作、4 剧集、8 道具 | 缺动作包/道具包/剧本模板的批量供给 | 产量撑不起「每天一场」 |

## 6. 盘点结论

1. **基础设施比想象中完整**：分层动效库、VRMA 管线、剧本 schema、生成与排期都在，缺的是把它们接成「表演」。
2. **最关键的断点是 cue 白名单**：`move / sound / effect` 只有类型没有执行，导致走位、音效、特效全部缺席；放开这三个 cue 的收益远大于再加 20 个动作。
3. **第二断点是生成器的自我限制**：提示词禁止 `speak/sound/move`，等于把「剧场」降级成「小动作 + 台词」。
4. **第三断点是入口**：生成默认关闭、只在桌宠播，用户看不到，自然不会觉得「每天有新剧」。

这三件事，正好对应 v6.0 的三条主线。
