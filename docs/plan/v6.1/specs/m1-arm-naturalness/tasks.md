# M1 任务清单

> 规格：[spec.md](./spec.md)。按顺序执行，每步跑定向测试。

## 审计

- [ ] T0.1 新增 `scripts/avatar/audit-arms.mjs`：三模型 × 关键动作骨骼/掌心采样
- [ ] T0.2 输出基线表，问题项登记到 `01-motion-naturalness.md`

## 手臂意图

- [ ] T1.1 `palm-up / clap / clap-open / tidy-hem`
- [ ] T1.2 `point-* / watch / write / strum / salute`
- [ ] T1.3 `cover-mouth / offer-hand / chin-rest / yawn / eat-*`
- [ ] T1.4 单测：肘角、掌心法线、左右相位

## 管线

- [ ] T2.1 `applyMotion` 命中 `POSE_EXECUTORS` 时优先执行器
- [ ] T2.2 首尾单端意图也接管，缺失端回 `HANG` 并计 degraded
- [ ] T2.3 过渡/中断走意图插值，首尾 `pose.arms-hang`
- [ ] T2.4 HUD 显示手臂意图降级原因

## 校验与回归

- [ ] T3.1 组合姿态校验（肘/上臂/掌心/腕偏）
- [ ] T3.2 golden 快照按模型族扩展
- [ ] T3.3 `pnpm check` + `pnpm test:unit`
- [ ] T3.4 定向 E2E 11 条
- [ ] T4.1 三模型真机截图与审计表
- [ ] T4.2 提交并按里程碑推 `tencent/plan/v6.1`
