# v5.8 任务：有自己

> 勾选即代表完成并有测试/验收证据；M0 未评审前不动代码。
> 关联：[选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md)

## M0 决策与契约冻结

- [x] D1 首版范围：完整自学习（自我策略、偏好演进、可主动发起）
- [x] D2 存储：新增 6 表 + `v061`，`LATEST_SCHEMA_VERSION = 61`
- [x] D3 身份归属：`selfKey = settings.avatarModelId`，换形象即另一个「她」
- [x] D4 控制边界：可见可改可删；自我记忆/反思默认开启；主动发起默认关闭
- [x] D5 抽取分级：经历/感受/偏好 T0；承诺/边界/信念 T1 待确认（7 天归档）
- [x] D6 反思节奏：dreaming 触发、每日 ≤1 次、新增记忆 ≥3；手动 1 次/小时
- [x] D7 主动发起：独立开关、每日 ≤3、间隔 ≥180 分钟、静默规则、只提议不执行
- [x] D8 自学习口径：行为信号、EMA 0.2、周衰减 0.9、active ≤12
- [x] D9 自发小动作：默认开启但低频（20 分钟/次、每日 ≤6、静默规则）
- [x] 冻结 `spec.md` / `contracts.md` / 本文；确认 Non-Goals 不变

## M1 数据层

- [x] `packages/database/src/migrations/v061-avatar-self.ts`：6 表 + 7 索引（纯加法）
- [x] `packages/database/src/migrations/runner.ts`：注册 61，更新 `LATEST_SCHEMA_VERSION`
- [x] `packages/database/src/migrations/v061-avatar-self.test.ts`：建表、幂等、旧库升级
- [x] `packages/shared/src/types/self/index.ts` + `types/index.ts` 导出
- [x] `packages/shared/src/constants/self/index.ts` + `constants/index.ts` 导出
- [x] `packages/database/src/repositories/pet/self/self-profile-repo.ts`
- [x] `packages/database/src/repositories/pet/self/self-memory-repo.ts`（列表/候选/去重/取代/上限）
- [x] `packages/database/src/repositories/pet/self/self-desire-repo.ts`（open 上限、过期、挑选）
- [x] `packages/database/src/repositories/pet/self/self-strategy-repo.ts`
- [x] `packages/database/src/repositories/pet/self/self-event-repo.ts`（写入 + 保留 1000）
- [x] 仓储单测：状态机、去重、上限、审计保留（9 例）
- [x] 验收：`pnpm --filter @wbfm/database test` 96 文件 353 例全绿；旧库升级后 6 表为空；`pnpm typecheck` / 结构 / 行数 / 导出 / ESLint 通过

## M2 自我档案与注入

- [x] `packages/core/src/self/self-profile.ts`：`ensureSelfProfile` / `getSelfProfile` / `updateSelfProfile` / `resetSelfProfile`
- [x] `packages/core/src/self/self-prompt.ts`：`buildSelfBlock`（预算裁剪、关闭零输出）
- [x] `packages/core/src/self/self-awakening.ts`：首次自述生成 + 模板兜底（展示由 M7 面板/桌宠接入）
- [x] `packages/core/src/chat/context/prompt-types/index.ts`：`selfBlock` 字段
- [x] `packages/core/src/chat/context/prompt.ts`：全局追加后插入 `【她的自我】`
- [x] `packages/core/src/chat/context/assembly/prompt.ts`：产出 `selfBlock`（读设置与 `avatarModelId`）
- [x] `packages/core/src/chat/context/turn-context.ts` + `assembly/tools.ts` + `turn-context-assembly.ts`：透传
- [x] 设置字段与默认值：`selfMemoryEnabled` / `selfReflectEnabled` / `selfIdleExpressionEnabled` / `selfInitiativeEnabled` / 上限与间隔（`SelfSettingsFields` 交叉引入，避免 domain.ts 超行）
- [x] 测试：段顺序、预算裁剪、关闭时不出现、首次自述兜底、换形象隔离（14 例）
- [x] 验收：`pnpm --filter @wbfm/core test` 370 文件 2148 例全绿；`pnpm typecheck` / 结构 / 行数 / ESLint 通过

## M3 自传体记忆

- [x] `packages/core/src/self/self-extract.ts`：提示词（5 条红线）、JSON 解析、T0/T1 分级
- [x] 回合后旁路接线：沿用 `memory/turn-memory.ts` 的 done 后任务，独立失败
- [x] 每回合 ≤3 条、subjectKey 去重/取代、7 天候选归档（抽取前自愈，不新增定时任务）
- [x] 审计：`memory.extract` / `memory.extract_failed` / `memory.supersede` / `memory.archive` / `desire.create`
- [x] 测试：第一人称、拒绝用户事实、分级、去重、上限、连续空结果节流（20 例）
- [x] 验收：core 374 文件 2168 例全绿；`pnpm typecheck` / 结构 / 行数 / ESLint 通过

## M4 反思与自学习

- [x] `packages/core/src/self/self-reflect.ts`：`shouldReflect` / `runSelfReflection`（提示词与落库拆为 `self-reflect-prompt.ts` / `self-reflect-apply.ts`）
- [x] 反思接入 dreaming 触发点（`runMemoryWorkspaceDream` 末尾同窗口调用），每日 ≤1 次、手动 1 小时冷却
- [x] `packages/core/src/self/self-strategy.ts`：EMA、clamp、周衰减、退役、active 上限（纯函数 + 落库包装）
- [x] 策略回写 API：`recordStrategyOutcome`；主动发起/自发表达/任务提议的调用点随 M5/M6 接入
- [x] 叙事回滚：`restoreNarrative` 新增 corrective 记录 + 版本 +1；pending 可确认/拒绝
- [x] 测试：触发门槛、240 字与第一人称、pending 不注入、回滚、公式边界（16 例）
- [x] 验收：core 376 文件 2184 例全绿；`pnpm typecheck` / 结构 / 行数 / ESLint 通过

## M5 心愿与表达

- [x] `packages/core/src/self/self-desire.ts`：新增、列表、满足/放弃、open 上限、过期
- [x] 抽取输出接入心愿（M3 已接，≤2 条/回合）
- [x] 桌宠表达：`use-pet-self-expression.ts`（待机 ≥10 分钟、按心愿强度挑选、动作 + 一句台词）
- [x] 频次：服务端 20 分钟/次、6 次/天、强度 ≥0.6；前端失败/空结果顺延一个间隔；安静/睡眠/专注/勿扰/剧本静默
- [x] 测试：领取额度、间隔、每日上限、过期、开关与静默（core 5 例 + web 3 例）
- [x] 验收：`/api/self/desires/next` 领取一次后 20 分钟内为空；静默条件下 0 输出

## M6 主动发起

- [x] `packages/core/src/self/self-initiative.ts`：挑选心愿、开关/勿扰/静默/额度/间隔/冷却闸门
- [x] `/api/chat/proactive` 接入：开启时改用心愿驱动；被挡住返回空轮（不退回通用问候）；`proactive-turn` 增 `initiativePrompt` 与自我块
- [x] 结果回收：发送 10 分钟后检查用户消息；连续 3 次无回应进入 24 小时冷却；同步回写 initiative 策略
- [x] 审计：`initiative.send` / `initiative.blocked` / `initiative.replied` / `initiative.ignored`
- [x] 提议任务只生成一句询问（提示词约束「要不要我……」），用户确认后走既有计划/审批，不自动执行
- [x] 测试：关闭、proactive 未开、安静/专注/睡眠/勿扰、额度、间隔、冷却、结果回收（7 例）
- [x] 验收：开关关闭 0 发起；开启后 24h 内不超过每日上限；被挡住时前端无气泡

## M7 面板、评测与收口

- [x] `apps/web/src/app/api/self/*` 全部端点 + `self-routes.test.ts`（15 路由：概览/档案/重置/觉醒/记忆/心愿/反思/策略/审计/导出；9 例路由测试全绿）
- [x] `apps/web/src/features/self/`：`self-panel` / `self-switches` / `self-profile-card` / `self-narrative-card` / `self-memory-list` / `self-desire-list` / `self-strategy-list` / `self-audit-list` + `use-self.ts`
- [x] 设置页入口（情绪与关系分组）与中英文案；危险区二次确认（暂停/重置）；导出 JSON / Markdown
- [x] `scripts/eval/eval-self.mjs` + `scripts/eval/fixtures/self/*.json` + `pnpm eval:self`（fixtures 3 例 + API 全链路 7 例）
- [x] 定向 E2E：`with-server` 起真实 Next + mock AI，10/10 通过（建档→编辑→心愿→领取额度→反思失败静默→导出→审计→重置）
- [x] 门禁：`pnpm check`、`pnpm selftest`（7/7）、`pnpm eval:self`（10/10）、core 379/2204、database 96/353、web 343/1652 全绿
- [x] 文档：版本总结（`version-summary.md`）、发行说明（`docs/roadmap/v5.8.0-release-notes.md`）、blog 3 篇、路线图与 plan 索引更新
- [x] 发布：`v5.8.0` tag（2026-11-28 已打并推工蜂 `tencent`，仅源码）
