# M1 动作自然度 · 实施规格

> 状态：✅ 已实施（M1/M2/M3，2026-11-30）。对应 [v6.1 README](../README.md) 的 M1–M3。
> 目标：让剧场表演动作的手臂方向跨模型一致，消除反关节、手抬错位与穿模。

## 1. 范围

| 项 | 内容 |
|---|---|
| 必做 | 为表演/社交姿势补齐世界方向手臂意图；`applyMotion` 执行器感知 |
| 必做 | 过渡段统一走世界方向插值，首尾回 `pose.arms-hang` |
| 必做 | 组合姿态校验 + golden 快照 + 降级计数 |
| 不做 | 3D 道具、资产服装、打包态内存（见 [02-leftovers.md](../02-leftovers.md)） |

## 2. 关键决策

| 决策 | 选择 | 理由 |
|---|---|---|
| 手臂数据形态 | 世界方向 `upper/lower/palm` 意图，不用欧拉 | 归一化骨骼 rest 朝向随模型不同；v3.0 已验证欧拉会漂移 |
| 意图存放 | 复用 `arms/pose-intents.ts`，不新建表 | 单一来源，动作/姿势共享 |
| 动作管线 | `applyMotion` 命中 `POSE_EXECUTORS` 时优先执行器；否则意图插值；最后才欧拉 | 不推翻现有执行器，逐步收口 |
| 过渡 | 首尾锚点 `pose.arms-hang`，按意图插值 | 避免欧拉 slerp 经过手臂水平中间态 |
| 缺失意图 | 记录 degraded + HUD 提示，不静默 | 让问题可见，便于补内容 |

## 3. 文件改动

### 修改

| 文件 | 改动 |
|---|---|
| `apps/web/src/features/avatar/animation/arms/pose-intents.ts` | 新增 `pose.palm-up / clap / clap-open / tidy-hem / point-* / watch / write / strum / salute / cover-mouth / offer-hand / chin-rest / yawn / eat-*` 意图 |
| `apps/web/src/features/avatar/animation/arms/motion-intent.ts` | 首尾只有一端有意图时也接管：缺失端回 `HANG`，并返回 degraded 标记 |
| `apps/web/src/features/avatar/animation/adapters/vrm.ts` | `applyMotion` 采样后优先命中 `POSE_EXECUTORS`（按 `sample.t` 权重），再走意图插值，最后欧拉 |
| `apps/web/src/features/avatar/animation/constraints/index.ts` | 新增组合姿态检查：肘角、上臂-躯干夹角、掌心法线、腕偏 |
| `apps/web/src/features/stage/script/script-stage-layer.tsx` | 已按 cue 统计 degraded；补充「手臂意图降级」原因 |
| `packages/motion/src/poses/perform/{upper,social}.ts` | 仅保留非手臂骨骼欧拉；手臂值改为意图引用（或标注由意图接管） |

### 新增

| 文件 | 内容 |
|---|---|
| `apps/web/src/features/avatar/animation/arms/__tests__/pose-intents.test.ts` | 每个姿势的肘/腕世界方向与掌心法线断言 |
| `apps/web/src/features/avatar/animation/__tests__/motion-executor.test.ts` | `applyMotion` 命中执行器、无双重写入、过渡回垂臂 |
| `scripts/avatar/audit-arms.mjs` | 三模型关键动作审计，输出骨骼世界坐标与掌心法线 |

## 4. 验收

1. 三模型（雪团/冉卡露丽/菲比）在 `palm-up / think / tidy-hem / clap / point / salute / wave-left` 下：
   - 肘角 5–145°，无反向；
   - 上臂不穿躯干，手不穿脸/裙摆；
   - 掌心方向符合语义；
   - 左右不同相位。
2. `pnpm check`、`pnpm test:unit` 全绿；定向 E2E 11 条不回归。
3. 审计脚本输出 PASS/FAIL 表，所有项 PASS 或进入明确白名单。
4. 新增姿势若未登记意图，HUD/调试输出 degraded，不允许静默走欧拉。

## 5. 风险与对策

| 风险 | 对策 |
|---|---|
| 意图数值仍需逐模型调 | 意图是世界方向；用审计脚本对比落点，不重写欧拉 |
| 执行器与意图双重写手臂 | 明确最后写者：执行器 > 意图 > 欧拉；同一帧只走一条 |
| 现有 golden 大量变更 | 按模型族新增快照，不覆盖旧快照；逐条说明差异 |
| 过渡仍出现中间态 | 过渡只走意图插值；首尾强制 `pose.arms-hang` |

## 6. 需要批准

1. 先补意图（M1），暂不批量改写所有姿势为执行器；
2. 允许 golden 快照按模型族扩展；
3. 缺失意图时 HUD 显示 degraded，而不是静默回退。
