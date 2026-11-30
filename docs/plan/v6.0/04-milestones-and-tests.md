# v6.0 里程碑、任务与测试矩阵

> 原则：每个里程碑都能独立验收；不允许「先做 UI、后补引擎」。
> 依赖：M0 → M1 → M2 → M3 → M4 → M5，其中 M4 依赖 M1–M3，M5 依赖 M4。

## 1. 里程碑依赖

```mermaid
%%{init: {"themeVariables": {"fontSize": "14px"}, "flowchart": {"wrappingWidth": 600, "htmlLabels": false, "nodeSpacing": 30, "rankSpacing": 30}}}%%
flowchart LR
  M0["M0 契约冻结"] --> M1["M1 动作段落"]
  M0 --> M2["M2 走位镜头"]
  M0 --> M3["M3 道具交互"]
  M1 --> M4["M4 演出类型"]
  M2 --> M4
  M3 --> M4
  M4 --> M5["M5 每日剧场"]
```

## 2. M0：契约冻结

> 状态：✅ 已完成（2026-11-30）。新增 cue 只进契约，运行期仍按 M0 忽略列表跳过；
> 待 M1（sequence）、M2（move/camera）、M3（道具交互）逐个接线。

| 任务 | 内容 | 验收 |
|---|---|---|
| T0.1 | 剧本 schema v2：`sequence` / `move` / `camera` / 道具新动作 / `showType` / `cast` / `stage` | ✅ zod 校验用例通过；旧剧本解析结果不变（[cues.test.ts](../../../packages/shared/src/schemas/script/cues.test.ts)） |
| T0.2 | 演出谱（PerformanceScore）类型与编译器骨架（beats → tracks） | ✅ 编译器单测：轨道顺序、时长对齐（[compile.test.ts](../../../packages/shared/src/schemas/script/performance/compile.test.ts)） |
| T0.3 | 降级规则：Live2D、2D 舞台、无模型三条路径 | ✅ 降级用例：忽略新 cue 且不中断（[degrade.test.ts](../../../packages/shared/src/schemas/script/performance/degrade.test.ts)） |
| T0.4 | 动作包格式（MotionPack）与许可字段 | ✅ manifest 校验用例；非法 license 拒绝（[motion-pack.test.ts](../../../packages/shared/src/schemas/script/performance/motion-pack.test.ts)） |
| T0.5 | 剧本 schema 版本号与兼容校验：旧剧本零回归；不新增功能开关 | ✅ 旧/新剧本解析用例；版本缺失按 v1 处理（[scene.test.ts](../../../packages/shared/src/schemas/script/scene.test.ts)） |

## 3. M1：动作段落与组合

> 状态：✅ 已完成（2026-11-30）。`sequence` 已从忽略列表接线；方向变体与 16 条新动作已进注册表；
> 真机抽样待 M4 小剧场合成舞台后统一录制。

| 任务 | 内容 | 验收 |
|---|---|---|
| T1.1 | `sequence` cue 编译与调度：步骤按 `at` 触发，可被打断 | ✅ 单测：8 步序列按序执行；打断后不再触发剩余步骤（[director-sequence.test.ts](../../../apps/web/src/features/avatar/script/__tests__/director-sequence.test.ts)） |
| T1.2 | 过渡规则：同肢体串行 crossfade，不同肢体并行；fade 默认 120ms | ✅ 过渡矩阵测试：手臂/躯干/头组合（[transitions.test.ts](../../../packages/shared/src/schemas/script/performance/transitions.test.ts)） |
| T1.3 | 动作方向变体：`left / right / front` 三向；缺向时回退 | ✅ `motion.point` 提供 left/front 变体，right 回退基础；变体解析单测（[motion-library.test.ts](../../../apps/web/src/features/avatar/animation/__tests__/motions/motion-library.test.ts)） |
| T1.4 | 内容扩容：新增 ≥15 条动作（指、摊手、鼓掌、思考、看表、整理衣角等） | ✅ 新增 16 条动作 + 15 个姿势，注册表计数与姿势存在性用例（[perform.test.ts](../../../packages/motion/src/motions/perform/perform.test.ts)） |
| T1.5 | 失败恢复：sequence 中途资源缺失时降级为单动作 | ✅ 用例：缺 motion 时剔除该步、保留剩余首个合法步骤并告警（[validate.test.ts](../../../apps/web/src/features/avatar/script/validation/validate.test.ts)） |

## 4. M2：走位、朝向与镜头

> 状态：✅ 已完成（2026-11-30）。引擎、适配器与桌宠画布走位已接线；
> 三席小剧场的镜头/灯光渲染消费放在 M5 舞台合成时接入，真机录屏与 E2E 同步在 M5 验收。

| 任务 | 内容 | 验收 |
|---|---|---|
| T2.1 | 3D 舞台坐标系：米制、可行走区域、与 2D 槽位映射 | ✅ 坐标转换/越界用例（[stage-space.test.ts](../../../packages/shared/src/schemas/script/performance/stage/stage-space.test.ts)） |
| T2.2 | `move` cue：走/跑/挪，朝向目标（相机/角色/角度） | ✅ 适配器与桌宠画布走位单测（[vrm-adapter-stage.test.ts](../../../apps/web/src/features/avatar/script/adapters/vrm-adapter-stage.test.ts)、[vrm-pose-layer.test.ts](../../../apps/web/src/features/avatar/vrm/__tests__/vrm-pose-layer.test.ts)）；真机录屏留 M5 |
| T2.3 | 镜头预设：wide/medium/close/over-shoulder/follow，最短停留与次数限制 | ✅ 预设矩阵与节流单测（[camera-plan.test.ts](../../../packages/shared/src/schemas/script/performance/stage/camera-plan.test.ts)）；渲染消费留 M5 |
| T2.4 | 灯光情绪预设（2–3 套），随 ShowType 切换 | ✅ 三套灯光 + ShowType 派生（[lighting.test.ts](../../../packages/shared/src/schemas/script/performance/stage/lighting.test.ts)），并写入演出谱 `lighting` |
| T2.5 | 2D 舞台降级：忽略 move/camera，保留槽位 | ✅ 后端降级矩阵用例 + 控制器缺能力时告警跳过；既有 2D 舞台 E2E 随 M5 全量回归 |

## 5. M3：道具交互

> 状态：✅ 已完成（2026-11-30）。新增笔 / 吉他 / 凳子三个自建占位资产；
> give/place 的多角色交接与落点渲染留到 M4 对手戏与 M5 舞台合成，当前降级为收起并告警。

| 任务 | 内容 | 验收 |
|---|---|---|
| T3.1 | 道具动作：hold / use / give / place / put-away | ✅ 状态机用例（[prop-state.test.ts](../../../packages/shared/src/schemas/script/performance/props/prop-state.test.ts)）+ 适配器串联 |
| T3.2 | 道具动画扩容：≥6 种（pour/flip/strum/write/raise/wipe） | ✅ 六种动画采样用例（[prop-animation.test.ts](../../../apps/web/src/features/avatar/vrm/props/prop-animation.test.ts)） |
| T3.3 | 道具与动作绑定：`use` 触发对应手臂/手指姿势 | ✅ `usePose`（pose.strum / pose.write）在 use 时应用；真机抽样留 M5 |
| T3.4 | 道具组合 `pair`（凳子+吉他、桌+茶具） | ✅ 白名单 `PROP_PAIRS` 编译期校验（[validate-props.test.ts](../../../apps/web/src/features/avatar/script/validation/validate-props.test.ts)） |
| T3.5 | 预加载与预算：单场 ≤4 件道具，超限拒绝 | ✅ 单场道具预算 4，超出 cue 被剔除并记录；GLB 体积沿用资产门禁 |

## 6. M4：演出类型模板

> 状态：✅ 已完成（2026-11-30）。四个模板为 shared 纯函数（参数 → Scene v2），
> 样例注册为内置场景 `show.dialogue/song/dance/skit.sample`，dev 通过 `__petDebug.playScene` 真机播放；
> 三席同台合成、BGM 实际发声与镜头/灯光渲染、生成器按 ShowType 开放 cue 子集随 M5 舞台验收。

| 任务 | 内容 | 验收 |
|---|---|---|
| T4.1 | `dialogue` 模板：台词 + 表情 + 手势 + 走位 | ✅ 单测覆盖台词/表情/手势/走位/镜头与时长（[templates.test.ts](../../../packages/shared/src/schemas/script/performance/templates/templates.test.ts)）；样例 `show.dialogue.sample` |
| T4.2 | `song` 模板：BGM + 节拍口型 + 手势 + 麦克风道具 | ✅ `songBeatPlan` 口型对齐强拍；麦克风 hold/use/put-away；样例 `show.song.sample` |
| T4.3 | `dance` 模板：动作序列 + 走位 + 灯光 | ✅ 4×8 步序列、8 个不重复动作、cool 灯光（[templates-stage.test.ts](../../../packages/shared/src/schemas/script/performance/templates/templates-stage.test.ts)）；样例 `show.dance.sample` |
| T4.4 | `skit` 模板：2–3 人对手戏 + 道具 + 递接 | ✅ pair/give/facing 目标均在 cast 内；样例 `show.skit.sample` |
| T4.5 | 模板参数化：角色/主题/时长/道具由外部传入 | ✅ 参数校验 + 同参数稳定/异参数差异单测 |

## 7. M5：每日剧场闭环

> 状态：✅ 已完成（2026-11-30）。调度默认开启（每天 2 场、20:00 窗口）、三席选角与旧剧本 actor 回填、
> 「今晚有戏」舞台模式、日记重演/删除、质量评测与设置页分区均已落地；
> 舞台道具暂以状态提示呈现（3D 道具层留 v6.1），T5.0c 的逐状态引擎 UI 仍为部分。
> 验收补课（2026-11-30）：新增 `stage-script-v60.spec.ts` 与 `pet-journal-v60.spec.ts`（5 条），连同既有 `stage-v19` 共 11 条 E2E 全绿；
> 修复舞台深链 id 含点号被拒、`instrumentation` Edge 编译拉入原生依赖两个回归；
> 真机采样后修复加载幕文案、warm 灯光、走位穿模，并移除全 VRM 舞台多余的全屏 WebGL 画布（详见 §8.2）。

| 任务 | 内容 | 验收 |
|---|---|---|
| T5.0a | **拆除构建期开关**：生成/播放链路改为运行时能力，默认可用；`WBFM_PET_SCRIPT` 仅保留控制调试面板与普通触发 | ✅ 已前置实现（2026-11-29）：按 VRM 形象启用，正式构建可用 |
| T5.0b | **心跳载体去桌宠依赖**：服务端常驻心跳，桌宠关闭也能按期生成 | ✅ 已前置实现：Node 容器初始化后 1 分钟首查、每 15 分钟一次；reset 前停止旧定时器；单测覆盖首查/周期/失败 |
| T5.0c | 设置页显示引擎真实状态（未配置模型 / 预算用尽 / 已排期），杜绝「能点但不生效」 | 🟡 部分：说明文案已写清服务端节奏与模型要求，逐状态 UI 留后续 |
| T5.1 | 调度改造：每日窗口 + 手动点播 + 勿扰顺延 + 默认开启每天 2 场（0–24 可调） | ✅ 窗口/次数/勿扰顺延/默认值单测（[schedule.test.ts](../../../apps/web/src/features/avatar/script/generation/schedule/schedule.test.ts)） |
| T5.2 | 选角：三席均衡 + 关系/情绪匹配 | ✅ 纯函数 `selectShowCast` 连续 5 场分布测试 + 旧剧本 actor 回填（[cast-plan.test.ts](../../../packages/shared/src/schemas/script/performance/stage/cast-plan.test.ts)） |
| T5.3 | 小剧场演出与「今晚有戏」入口 | ✅ 舞台 `?stage=script&scene=` 模式 + 工具栏入口；单测覆盖选角/动作映射；E2E 覆盖开演/暂停/重播/退出与入口回落（[stage-script-v60.spec.ts](../../../tests/e2e/stage-script-v60.spec.ts)） |
| T5.4 | 剧场日记：列表/回看/重演/删除 | ✅ 日记保存完整剧本、列表剥离正文；重演跳舞台、删除走 `DELETE /api/pet/script/journal`；单测覆盖存取/删除，E2E 覆盖列表/重演/删除（[pet-journal-v60.spec.ts](../../../tests/e2e/pet-journal-v60.spec.ts)） |
| T5.5 | 质量评测脚本：合法率/多样性/道具成对/时长/去重 | ✅ `evaluateShowQuality` + `/api/pet/script/quality/show` + 单测 |
| T5.6 | 设置页「她的舞台」分区 | ✅ 开关/次数/生成窗口/日记保留/主动播放/质量汇总 |

## 8. 测试矩阵

| 层 | 覆盖 | 工具 |
|---|---|---|
| 单元 | schema 校验、演出谱编译、序列调度、走位数学、镜头限制、道具状态机 | vitest |
| 集成 | 生成 → 编译 → 预检 → 入队；降级路径 | vitest + mock 模型 |
| 动效 | 过渡矩阵、方向变体、组合动作不抖 | 现有动效测试框架 |
| E2E | 小剧场完整演出、今日剧场入口、回看重演、2D 舞台零回归 | Playwright |
| 评测 | 生成质量指标（离线固定上下文） | 现有 eval 脚本思路 |
| 资产 | 动作包/道具包体积、license、引用完整性 | 现有 `check:assets` 扩展 |

### 8.1 已自动覆盖（E2E）

| 覆盖项 | 用例 | 备注 |
|---|---|---|
| 脚本模式开演、台词/状态卡、暂停/继续、重播、退出 | `stage-script-v60.spec.ts` | 深链内置样例，不依赖模型 |
| 「今晚有戏」入口无模型回落 | `stage-script-v60.spec.ts` | 生成失败回落 `show.dialogue.sample` |
| 未知剧本空场提示与退出 | `stage-script-v60.spec.ts` | `scene=missing.e2e` |
| 日记列表、重演跳舞台、删除后消失 | `pet-journal-v60.spec.ts` | 真实 GET/DELETE；种子走 `WBFM_MOCK_AI=1` 专用接口 |
| 2D 舞台零回归 | `stage-v19.spec.ts` | 既有套件 |

### 8.2 真机采样记录（2026-11-30）

> 实测环境：Windows + Chrome 153，`next dev` + `WBFM_MOCK_AI=1` 隔离数据根，由 Computer Use 实机操作。
> 首轮结论：PASS 5、FAIL 3；修复后复测：PASS 7、FAIL 1（R5 为已登记的 v6.1 限制）。

| # | 项目 | 场景 | 判定标准 | 状态 | 实测证据 |
|---|---|---|---|---|---|
| R1 | 三席同台 | `show.skit.sample` | 三席同时可见，无重叠站位 | ✅ PASS | 三席与名牌同框，wide 镜头间距清晰 |
| R2 | 走位穿模 | dialogue 中段 `move near` | 角色不互相穿透、不出画 | ✅ PASS（修复后） | 开场按 `stage.positions` 落位，靠近保持 0.3 间距；第 5 句截图无叠身 |
| R3 | 镜头切换 | wide → medium → close | 无眩晕级跳变，默认 wide | ✅ PASS | 第 3 句全身 wide → 第 5 句上半身 close |
| R4 | 口型对齐 | `show.song.sample` 强拍 | 口型与节拍对齐，无持续张嘴 | ✅ PASS | 相邻两帧嘴型张开→闭合 |
| R5 | 道具 | 麦克风 / 吉他 / 茶杯 | hold/use/put-away 可见且不脱手 | ❌ FAIL（已知限制） | 仅 HUD 文本，无 GLB 道具；与 v6.1 计划一致 |
| R6 | 灯光 | dialogue warm / dance cool | 染色覆盖舞台且不压死角色 | ✅ PASS（修复后） | warm 改 `screen` 后背景呈暖棕；dance 冷蓝正常 |
| R7 | 性能档 | 全渲染 / 省电档 | 切档不黑屏，发言者仍 live | ✅ PASS | 省电档下发言者 `data-live=true`，其余 false |
| R8 | 日记重演/删除 | `/journal` | 与 E2E 结果一致，桌面端无白屏 | ✅ PASS | 重演跳 `gen.realcheck.stage`；删除有 toast 与空态 |

**修复与复测（2026-11-30）**：

| 项 | 修复 | 复测证据 |
|---|---|---|
| 加载幕文案 | `script-stage-layer.tsx` 在模型就绪前统一显示「正在准备演出…」 | 不再出现「没有找到这场戏」 |
| warm 灯光 | `STAGE_LIGHTING_STYLES` 增加 `blendMode`，warm/spot 改 `screen` | dialogue 背景由冷蓝变为暖棕；单测锁定 warm=screen |
| 走位穿模 | 开场按 `scene.stage.positions` 米制落位；`near` 保持 0.3 间距；落点与他人重叠时自动避让 | dialogue 第 5 句、skit 第 7/10 句截图三席分离；`script-position.test.ts` 7 条用例 |
| 舞台内存 | 全 VRM 舞台不再创建空的 Live2D 全屏 PIXI/WebGL 画布 | canvas 3→2，JS heap 307→273MB；30s 与刷新后无增长 |
| dev 长路由 | 舞台 E2E 预热 `/chat`，`stage-v19` 退出等待放宽到 120s | 11 条 E2E 全绿（5 M5 + 6 既有舞台） |

**仍未处理（留 v6.1）**：

1. 3D 道具层：麦克风/桌子/茶杯只有状态提示，无 GLB 渲染。
2. skit/dance/song 出现「2–5 个动作降级」，需核对缺失动作清单。
3. 角色模型服装缺失（冉卡露丽仅 T 恤短裤、菲比材质缺失），属资产完整性问题。
4. dev 软件渲染下会触发「持续卡顿，已自动切换省电档」；打包态需复核。

## 9. 资产管线

- **动作**：优先用 `scripts/motion/bvh-to-vrma.mjs` 把授权 BVH 转 VRMA，进动作包；程序化动作负责微动作与反应；
- **道具**：GLB + manifest（`kind / contact / lateral / scale / yaw / license`），进包前跑体积与引用校验；
- **剧本**：手写剧集作为模板与回退池；生成剧本进队列，不直接进包；
- **预算**：单动作包 ≤2MB、单道具 ≤500KB、单场演出同屏道具 ≤4，全部纳入现有资产门禁。

## 10. 工程门禁

- 单文件 ≤300 行；新增模块优先拆文件，不改「上帝组件」；
- 不新增运行时依赖；three 与 VRM 生态沿用现有版本；
- 新 cue 必须有 zod 校验 + 单测 + 降级用例；
- **构建期开关门禁**：`pnpm check:env-flags` 只允许调试/元信息类 `NEXT_PUBLIC_*`；产品功能必须走运行时设置或服务端心跳（白名单与理由在 `scripts/check-env-flags.mjs`）。
- 数据库：剧场日记优先存 JSON（设置存储）；确需落库再评估迁移（`LATEST_SCHEMA_VERSION` 66 → 67）；
- `pnpm check`、`pnpm test:unit`、定向 E2E 全绿才允许合并。

## 11. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 动作资产不足 | 表演仍单薄 | 先程序化扩 15 条保底，再按包补 VRMA |
| 走位穿模/出画 | 观感崩坏 | 可行走区域 + 真机录屏验收 |
| 镜头切换眩晕 | 体验差 | 次数与停留限制，默认 wide |
| 生成质量不稳 | 剧场断更 | fail-closed + 手写回退 + 评测门禁 |
| 体积膨胀 | 安装包变大 | 资产预算门禁，按需加载 |
| 旧 E2E 回归 | 阻碍合并 | 新能力默认关；2D 舞台显式降级 |

## 12. 发布流程（与 v5.21 一致）

1. 计划分支 `plan/v6.0` 只推工蜂，供评审；
2. 开工后按里程碑合入 `main`，CI 全量门禁；
3. 版本末打 `v6.0.0` tag，走 GitHub Release（草稿 → 核对 → 转正式）；
4. 发布后补 `docs/roadmap/v6.0.0-release-notes.md` 与 `blog/v6.0/` 系列博客。
