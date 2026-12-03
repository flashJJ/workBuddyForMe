# v6.11 任务清单

> 状态：✅ 已收口（6.11.0 缩放 / 6.11.1 舞台行为解锁）。自动化与门禁已全绿；真机构图矩阵与长跑留桌面端补测。

## M0 `scale` cue 契约

- [x] **T0.1** `ScaleCue` 进 `Cue` 联合类型：`to` 0.6–1.8、`durationMs` ≤5000、`ease`、`returnOnEnd`、`actor`。
- [x] **T0.2** `cueTrack` 归 `body`（独占），`cueRequiresV2` 要求 `schemaVersion: 2`；旧剧本零回归。
- [x] **T0.3** 演出谱 `BodyScoreCue` / `durationOf` / `BASE_CUES` 收录 scale；生成器提示词给形状与用法。
- [x] **T0.4** 校验：非法 `to` / `durationMs` / `ease` 在 schema 层拒绝；`validate.ts` 不再二次拦截。

## M1 舞台布局缩放

- [x] **T1.1** `computeActorLayout` 接受 `ActorScaleOverride`，倍率乘进高度与宽度。
- [x] **T1.2** 过渡改为布局自带 `transition`（时长/缓动由 cue 决定，缺省 420ms ease-in-out）。
- [x] **T1.3** 放大时优先保头顶：中心下移，脚可落到画外；缩小时保持原位。
- [x] **T1.4** 滚轮反推基础 scale 时除掉覆盖，避免「剧本 1.5 × 滚轮再乘」。
- [x] **T1.5** 舞台脚本接入：`scale` cue 按 `actorSlot` 下发；换场/重播清 1，收场按 `returnOnEnd` 回落。

## M2 桌宠模型缩放

- [x] **T2.1** `VrmSquash` 增加表演倍率（0.6–1.3）与 ease-in-out 过渡，squash 叠加其之上。
- [x] **T2.2** `captureBase` 区分 fit / 非 fit：refit 后按新基准重新叠回倍率，回落不漂移。
- [x] **T2.3** `VrmController.setScale` + 适配器 `scale` 执行器，场景结束回落 600ms。
- [x] **T2.4** `returnOnEnd=false` 保留尺寸；控制器缺失能力只告警不中断。

## M3 舞台行为解锁（v6.11.1）

- [x] **T3.1** `VrmStageStance` 从每帧强制降为 base 级 claim：行为轨道声明腿脚时让位（不写不复位），退出后恢复。
- [x] **T3.2** 舞台可用行为 ≥10：bow / hands-on-hips / chin-rest / hug / yawn / eat-rice / work-focus / wake / scold-fat / head-pat。
- [x] **T3.3** 帧台账新增 `base:stage-stance`：行为接管时为 winner，冲突可见；不安全行为保留降级原因。

## M4 验证与收尾

- [x] **T4.1** 单测：cue 边界、布局倍率/防裁/滚轮反推、squash 倍率/refit、适配器回落。
- [ ] **T4.2** 真机：剧本 1.0→1.5→1.0、三席 0.8/1.2/1.6 构图矩阵、桌宠放大不脱手。*（待桌面端补测）*
- [ ] **T4.3** 长跑：缩放 30 次 + 行为切换，帧率/显存计数记录。*（待桌面端补测）*
- [x] **T4.4** 文档：changelog / pitfalls / standards / 发行说明 / roadmap 索引。
- [x] **T4.5** 门禁：`pnpm check`、`pnpm test`、`pnpm sync-version:check` 全绿。

已知边界：家具不随演员缩放（家具在演员本地场景内，自然跟随画布）；非等比形变明确不做；舞台仍不做躺/坐/抓取。
