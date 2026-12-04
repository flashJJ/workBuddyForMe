# v6.16 任务清单

> 状态：✅ M0–M4 完成（6.16.0）；真机验收修复已提交，发布门禁待签收。
> 顺序：M0 契约 → M1 多幕 → M2 质量 → M3 提示词 → M4 发行。每步先跑 `pnpm check` 与定向测试，里程碑结束跑 `pnpm test` 并提交。

## 现状核对（v6.15 之后）

| 能力 | 现状 | v6.16 要补 |
|---|---|---|
| 镜头/音乐 | 生成 beats 禁用 camera/sound；只能靠默认值或人工剧本 | 导演轨道 + camera-plan 约束 |
| 缩放 | 只靠 beat 内 scale cue | 导演轨道统一编排 |
| 节奏 | 无 tempo 概念 | `tempo` 影响镜头停留；多幕在 M1 消费 |
| 多幕 | 单场单幕 | 2–3 幕、幕间换景与清理 |
| 质量 | 失败原因/覆盖/降级 | 演出评分与低分拒绝 |

## M0 导演轨道契约

- [x] **T0.1** shared：`Scene.director` schema（tempo/camera/scale/audio），`sceneRequiresV2` 纳入。
- [x] **T0.2** `validateDirectorPlan`：at 范围与升序、步数上限、camera 最短停留/切换上限、close 必须有 target、target/actor 在 cast、scale/audio 范围。
- [x] **T0.3** `directorCues`：导演轨道 → camera/scale/sound cue；`compilePerformanceScore` 合并（时长/轨道口径一致）。
- [x] **T0.4** web：`flattenTimeline` 合并导演轨道，ScriptDirector 能实际播放；旧剧本零回归。
- [x] **T0.5** 生成：提示词增加 `scene.director` 形状与规则；解析跑 `validateDirectorPlan`，违规整条拒绝。
- [x] **T0.6** 单测：schema/constraints/cues/compile/timeline/parse；`pnpm check` + `pnpm test`。

> M0 落地：新增 `packages/shared/src/schemas/script/scene/director.ts`（`sceneDirectorSchema` + `validateDirectorPlan` + `directorCues` + `directorMinDwellMs`）；`Scene.director` 可选，使用即要求 `schemaVersion: 2`；`validateDirectorPlan` 复用 `CameraPlan`（800ms / 8 次，calm 抬到 1600ms），close 必须有 target，camera.target / scale.actor 必须在 cast，audio 受 showType 门禁（dialogue/dance 不开）。导演轨道在 `flattenTimeline` 与 `compilePerformanceScore` 里合并为既有 camera/scale/sound cue，执行端零改动；生成提示词新增 `scene.director` 形状与约束（BGM 曲目先手写，M3 改目录派生），解析违规整条拒绝。为守行数门禁，运行时用例拆到 `script/__tests__/director-v616.test.ts`。

## M1 多幕演出

- [x] **T1.1** 契约：`scene.acts`（2–3 幕）与幕间换景/客串再入场。
- [x] **T1.2** 执行：幕间清理（动作/道具/场景组/缩放/客串）与幕次状态。
- [x] **T1.3** 观测：幕次进入 `__stageDebug.session` 与会话快照。
- [x] **T1.4** 回归：3 幕连续演出、重播/打断按幕清理。

> M1 落地：shared 新增 `scene/acts.ts`（`sceneActSchema`：id/at/label/scene/guests；2–3 幕、首幕 at=0、升序、id 唯一；`sceneActIssues` 校验幕不晚于最后 beat、客串必须已在 guests 声明）；`Scene.acts` 可选且使用即要求 schemaVersion 2，`validatePerformanceRefs` 校验幕场景组已登记。运行时：ScriptDirector 按幕时间进入（同 at 先换幕再执行 cue），CueSink 新增可选 `act`；舞台 `applyStageAct`（`cues/stage-act.ts`）走会话 `end('act')` 清动作/道具/场景组/缩放，再对常驻席位逐席 show 本幕场景组、按幕声明接管客串在场（`resolveActGuestPhases`），最后 `session.enterAct`。观测：`sessionSnapshot(state, act)` 新增 `act`，面板显示「幕次」，`__stageDebug.session.act` 可断言。生成：提示词新增 `scene.acts` 规则；解析保留合法多幕、未登记场景组整条拒绝。为守行数与目录门禁，`CueSink` 契约移到 `avatar/script/sink/contracts.ts`、cue 分发拆到 `stage/script/cues/stage-cue-sink.ts`、cast 校验拆到 `shared/.../scene/cast-check.ts`。

## M2 编排质量

- [x] **T2.1** 演出评分（时长、句数、镜头切换、降级率、客串利用率）。
- [x] **T2.2** 评分进生成回归；低分整条拒绝或降级为单幕。
- [x] **T2.3** 质量报告展示导演轨道指标。

> M2 落地：shared 新增 `performance/quality/staging.ts`：`scoreShowStaging`（时长 60–180s、≥3 句台词、2–5 个镜头、客串声明的必须上台、降级率 ≤20% 等扣分项，0–100 分）与 `stripSceneActs`（降级为单幕）。阈值 `STAGING_SCORE_LIMITS`：低于 55 整条拒绝，低于 70 且有多幕时降级单幕。生成解析在引用校验后跑评分：低分返回 `staging:*` 整条拒绝，偏低多幕剥离 `acts` 后照常入队。`GenerationQualityReport` 新增 `staging`（场景数/平均分/低分场景/镜头切换/多幕场景），设置「生成质量」面板显示「编排评分 平均 · 低分 · 镜头切换 · 多幕」。

## M3 提示词扩展

- [x] **T3.1** 导演目录（镜头/曲目/缩放范围）由注册表派生。
- [x] **T3.2** 移除提示词里的手写白名单。
- [x] **T3.3** 提示词快照测试。

> M3 落地：内置曲目表移到 shared `performance/audio/bgm.ts`（`SCRIPT_BGM_TRACKS` / `SCRIPT_BGM_IDS`），舞台 `script-bgm.ts` 改为复用并保留原导出；director 增加 `DIRECTOR_SCALE_LIMITS`（schema 边界）与 `DIRECTOR_PROMPT_SCALE`（生成推荐区间）。`ScriptPrimitiveCatalog` 新增 `director { cameraPresets, tempos, bgmTracks, scale }`，由 shared 常量与曲目表派生；提示词第 16/16.1 条与「可用原语」段改用目录（镜头、曲目、缩放区间），删除手写的 `GENERATED_DIRECTOR_SOUNDS` 与字面量白名单。protocol 快照测试锁定「director 镜头/曲目/缩放区间来自目录，且不再出现旧字面量」。

## M4 文档与发行

- [x] **T4.1** 导演轨道契约与多幕编排指南。
- [x] **T4.2** v6.16.0 发行说明。
- [x] **T4.3** roadmap 与计划索引更新；门禁全绿。

> M4 落地：新增 [contracts.md](./contracts.md)（导演轨道字段/约束/执行/提示词目录、多幕结构/执行/观测、编排评分与阈值）；发行说明 [v6.16.0](../../roadmap/v6.16.0-release-notes.md) 已写，发布门禁沿用 v6.14 真机矩阵；版本号同步 6.16.0；roadmap 当前状态、版本索引与计划索引更新。

## 发布前真机验收（2026-12-04）

- [x] **T4.4** 桌面端真机跑通五人 + 三幕 + 导演轨道链路，修复 3 处问题。
- [x] **T4.5** 回填 [v6.14 真机矩阵](../v6.14/M2/desktop-matrix.md) 执行记录（部分项待补）。

> 真机修复：① 剧本时钟首帧快进（模型就绪后长任务使首帧 dt 达数秒，跳幕跳台词）→ 舞台循环单帧 dt 截断 1s；② 客串贴边裁切 → guest1/guest2 站位 0.07/0.93→0.14/0.86、倍率 0.76→0.7；③ 幕间缩放 600ms 回落导致中心席位画布数秒空窗 → 换场/重播/换幕瞬时清零；④ 剧本模式角色滚轮缩放被站位覆盖忽略 → 布局合并 payload 槽位 scale。60 轮资源计数、close 特写、滚轮缩放、省电档、双窗口退出均已真机验证；仅低配档对客串的处理与矩阵原文期望不一致，待产品确认后再定发版口径。

## 边界与顺序

- 导演轨道只编译成既有 cue，不新增渲染写入路径；
- AI 只提交意图，违规整条拒绝；
- 每里程碑一个 commit，不推送远端、不合 main。
