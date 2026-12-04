# v6.16 会排戏：AI 导演与多幕编排

> 状态：✅ 已发布 6.16.0（2026-12-04；GitHub / 工蜂 / Gitea 三远程同步）
> 主题一句话：**镜头、缩放、音乐与节奏不再由执行端猜，而是和台词一起被「排」出来。**
> 前置：v6.15（快照可回放、内容可管理、质量可读）
> 边界：AI 只提交意图，不直接写渲染层；导演轨道必须过 camera-plan 与会话仲裁。
> 任务：[tasks.md](./tasks.md) ｜ 上游规划：[next-versions-plan](../../roadmap/next-versions-plan.md)

## 1. 为什么做

到 v6.15，生成器已经能在原语白名单里排出台词、动作、道具与客串，但**演出感**仍靠两处手写：

1. 生成的 beats 里不允许 `camera` / `sound`，镜头与音乐只能靠舞台默认值或人工剧本；
2. 缩放只能通过 beat 里的 `scale` cue，缺少「什么时候推近、什么时候拉远」的整体节奏。

结果是一场戏「有内容、没运镜」：观众看到的是平铺直叙的动作清单。v6.16 把镜头/缩放/音乐/节奏抽成**导演轨道**，由 AI 在约束内编排，执行端只负责按意图落地。

## 2. 目标

| 目标 | 可量化结果 |
|---|---|
| 导演轨道 | 100% 通过 camera-plan（最短停留 800ms、单场 ≤8 次切换）与会话仲裁；超限整条拒绝 |
| 多幕 | 3 幕连续演出；幕间清理 0 残留 |
| 质量评分 | 生成场景平均分较 v6.15 提升；降级率下降 |
| 回归 | v6.14–v6.15 全部 PASS，长跑 60 轮通过 |

## 3. 方案要点

### P0-1 导演轨道契约（M0）

- `Scene.director?: { tempo?, camera?, scale?, audio? }`：
  - `camera: { at, preset, target? }[]`（预设取 `CAMERA_PRESETS`；`close` 必须有 target）；
  - `scale: { at, actor, to, durationMs? }[]`（0.6–1.8，600–2000ms）；
  - `audio: { at, sound, volume? }[]`（`bgm:theme-*` 内置曲目，未知 id 运行时降级为无 BGM）；
  - `tempo: 'calm' | 'normal' | 'lively'`（calm 把镜头最短停留抬到 1600ms）。
- 统一校验 `validateDirectorPlan`：`at` 范围与升序、步数上限、camera 最短停留/切换上限、`close` 必须有 target、`target`/`actor` 必须在 cast 内、scale 范围、audio 音量；
- 编译 `directorCues()`：导演轨道展开为现有 `camera` / `scale` / `sound` cue，复用会话 camera/audio/scale 通道与既有 writer，不新增执行路径；
- 时间轴：`flattenTimeline` 合并 beats 与导演轨道；`compilePerformanceScore` 同样合并（质量分与时长口径一致）；
- 生成：提示词增加 `scene.director` 形状与规则；解析阶段跑 `validateDirectorPlan`，违规整条拒绝；beats 里仍禁用 camera/sound/scale，避免同一效果写两处。

> 决策：导演轨道**编译为既有 cue**，而不是新增运行时轨道——执行端零改动，camera-plan 与会话仲裁原样生效。
> 决策：`tempo` 先只影响镜头最短停留（calm→1600ms），不引入新的时钟；多幕节奏在 M1 消费。

### P0-2 多幕演出（M1）

- 一场拆 2–3 幕：幕间换场景组/客串再入场，幕次进入会话快照与面板；
- 重播/打断按幕清理，幕间残留为 0。

### P0-3 编排质量（M2）

- 演出评分（时长、句数、镜头切换、降级率、客串利用率）进生成回归；
- 低分场景整条拒绝或降级为单幕。

### P0-4 提示词扩展（M3）

- 导演轨道由原语目录自动生成（含 BGM 曲目），不再手写镜头/音乐白名单。

### P0-5 文档与发行（M4）

- 导演轨道契约、多幕编排指南、v6.16.0 发行说明。

## 4. 里程碑

| 里程碑 | 内容 | 验收 |
|---|---|---|
| M0 | 导演轨道契约与生成接入 | camera-plan 约束 100% 生效；违规整条拒绝；旧剧本零回归 |
| M1 | 多幕演出 | 3 幕连续；幕间清理 0 残留 |
| M2 | 编排质量 | 评分进回归；低分拒绝/降级 |
| M3 | 提示词扩展 | 导演目录由注册表派生 |
| M4 | 文档与发行 | 契约、指南与发行说明 |

## 5. 验收与测试

- shared：`directorSchema` 形状、`validateDirectorPlan`（最短停留/切换上限/close target/cast/音量/升序）、`directorCues` 映射、compile 合并；
- web：`flattenTimeline` 合并导演轨道、ScriptDirector 实际播放 camera/sound/scale、生成解析拒绝违规导演轨道；
- 门禁：`pnpm check`、`pnpm test`、`pnpm sync-version:check`。

## 6. 风险与取舍

| 风险 | 对策 |
|---|---|
| AI 乱切镜头 | 先上硬约束（最短停留/上限/整条拒绝），再放开提示词 |
| 导演轨道与 beats 重复 | 生成侧禁用 beats 的 camera/sound/scale，只允许走 director |
| 旧剧本回归 | `director` 可选；无 director 时时间轴与编译完全不变 |
| tempo 语义膨胀 | M0 只影响镜头停留，其他节奏留到 M1 多幕 |

## 7. Non-Goals

- 不做实时多人协作演出；
- 不做动作捕捉与模型训练；
- 不让 AI 直接写渲染层（仍只提交意图）。

## 8. 依赖与顺序

- 依赖 v6.15 的会话快照（回放能看到导演轨道的裁决）、内容包（BGM/镜头素材）与质量报告；
- 顺序：M0 契约 → M1 多幕 → M2 质量 → M3 提示词 → M4 发行。
