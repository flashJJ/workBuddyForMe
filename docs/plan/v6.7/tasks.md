# v6.7 任务清单

> 状态：✅ M0–M5 全部完成，随 v6.9.0 发布（真机桌边姿势与工作态阶段采样通过）。

## M0 参考与边界

- [x] **T0.1** 新增 [reference-sources.md](./reference-sources.md)：VRMA / BOOTH / MoCap / CC0 数据集等来源、许可、可参考内容。
- [x] **T0.2** 明确「只作视觉参考、不引入外部资产」；记录动作卡模板与复评条件。

## M1 桌边动作组（L1）

- [x] **T1.1** `packages/motion/src/poses/semantics/desk-intents.ts`：桌边手臂意图（打字 / 看纸 / 翻页 / 托腮 / 够桌角 / 看屏幕 / 离桌 / 拿杯 / 喝 / 重心）。
- [x] **T1.2** `desk-intents.ts` 的姿势映射合并进 `POSE_ARM_INTENTS`，保持单一真源。
- [x] **T1.3** `packages/motion/src/poses/hands.ts`：新增 `type` 手型与 `handShapeBones` 复用入口。
- [x] **T1.4** 新增 `packages/motion/src/poses/desk/`：8 个可直接预览的桌边姿势 + 4 个内部帧（轻点 / 喝 / 重心左 / 重心右）。
- [x] **T1.5** `POSES` 注册桌边姿势；`withArmSemantics` 自动携带 arms 并剥离手臂欧拉。
- [x] **T1.6** 意图校验：桌边意图通过肘屈曲与掌心退化校验；`pose-intent-audit` 新增打字手落点断言（身前、髋头之间、键盘宽度）。

## M2 桌边动作组（L2）

- [x] **T2.1** `motions/desk.ts`：`motion.desk-type-loop`（1.8s 循环）、`motion.page-turn`（2.6s）、`motion.desk-sip`（3.4s，需茶杯）、`motion.desk-shift`（5s 循环）。
- [x] **T2.2** `motion.work-cycle`（26s）：打字 → 看屏幕 → 看纸 → 思考 → 回打字。
- [x] **T2.3** 注册到 `MOTIONS`，并新增「动作关键帧引用的姿势都存在」测试。

## M3 工作态阶段轮换

- [x] **T3.1** `behavior.work-focus` 的 enter 改为 `pose.desk-type`，loop 改为 `motion.work-cycle`。
- [x] **T3.2** 保留 `look down 0.1` 与思考表情，任何阶段不遮脸。
- [x] **T3.3** golden 快照仅更新 `behavior.work-focus` 一组，并在提交说明标注。

## M4 预览白名单

- [x] **T4.1** 新增 `PREVIEW_POSES`（36 项）：站姿 / 桌边 / 手势 / 社交情绪四组；坐姿与内部帧不暴露。
- [x] **T4.2** 动效菜单默认按白名单过滤，新增「显示全部（含内部）」开关；外部内容包无命中时回落全部。
- [x] **T4.3** i18n 增加 `stage.motion.showAll`（中英）。
- [x] **T4.4** 白名单测试：全部存在、去重、≤40、内部帧不出现。

## M5 验收与收尾

- [x] **T5.1** 修复 Composer 手臂求解的 mask 判断：`isBoneInMask` 只认单骨骼，组名必须用 `maskIncludes`；补单测。
- [x] **T5.2** 真机验证：桌边 5 个姿势手落点；work-focus 在 2s/11s/16s/21s 分别命中打字 / 看屏幕 / 看纸 / 思考；停止后手臂回待机。
- [x] **T5.3** `pnpm check`、motion 测试、avatar 全量、构建全绿。
- [x] **T5.4** 文档：changelog / pitfalls / 动作卡补充；README 状态收口。
- [x] **T5.5** 提交到 `plan/v6.7`，不 tag、不推送（发布另行确认）。

验收：桌边动作可独立预览且手不穿桌；work-focus 60 秒内至少 2 个阶段；预览菜单 ≤40 项；现有 116 项巡检无新增异常。
