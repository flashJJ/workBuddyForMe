# M1 任务清单

> 规格：[spec.md](./spec.md)。按顺序执行，每步跑定向测试。

## 审计

- [ ] T0.1 新增 `scripts/avatar/audit-arms.mjs`：三模型 × 关键动作骨骼/掌心采样
- [ ] T0.2 输出基线表，问题项登记到 `01-motion-naturalness.md`

## 手臂意图

- [x] T1.1 `palm-up / clap / clap-open / tidy-hem`
- [x] T1.2 `point-* / watch / write / strum / salute`（含 `wave-*`、`stance-stretch-up`）
- [x] T1.3 `cover-mouth / offer-hand / chin-rest / yawn / eat-*`
- [x] T1.4 单测：肘角、掌心法线、左右相位

## 管线

- [x] T2.1 `applyMotion` 命中 `POSE_EXECUTORS` 时优先执行器（停留姿势）
- [x] T2.2 首尾单端意图也接管，缺失端回 `HANG` 并计 degraded
- [x] T2.3 过渡/中断走意图插值，首尾 `pose.arms-hang` / `pose.idle-body`
- [x] T2.4 降级可见：`armIntentDegraded` + `__vrmDebug.state().armIntent` + 内容覆盖门禁

## 校验与回归

- [x] T3.1 组合姿态校验（肘/掌心；上臂-躯干与腕偏由审计脚本覆盖）
- [x] T3.2 golden 快照按模型族扩展（改为 T-pose / A-pose 合成骨架不变量测试）
- [x] T3.3 `pnpm check` + `pnpm test:unit`
- [x] T3.4 定向 E2E 11 条
- [ ] T4.1 三模型真机截图与审计表（舞台截图已入档，审计脚本 T0.1 待补）
- [ ] T4.2 提交并按里程碑推 `tencent/plan/v6.1`（提交已就绪，未推送）
