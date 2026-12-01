# v6.3 M2 任务清单

> 对应 `spec.md`；T1 共享契约 → T2 渲染层执行器 → T3 hook 编排 → T4 主进程超时 → T5 门禁。

## T1 共享契约

- [x] `packages/shared/src/pet/directive.ts`：`PET_DIRECTIVE_TIMEOUT_MARGIN_MS` + `directiveTimeoutMs(command)`
- [x] 单测覆盖：单步 say（15s+5s）/ motion 默认估算 / sequence totalMs / scene 基线

## T2 渲染层执行器

- [x] `directive/prop-plan.ts`：prop 动作 → 手持动作 + 共享计划（place 落台面、show/hide、removeTree）
- [x] `directive/stage-points.ts`：桌宠单窗槽位压缩与可视框夹取（±0.32 / farRight 0.4）
- [x] `directive/execute.ts`：控制器接口扩展（attachProp/showProp/useProp/syncStageProps/moveStageTo/setStageFacing）；async；prop/move/camera/lighting 分支
- [x] `prop-plan.test.ts`：attach 移除落点 / place 落 table.topY / place 显式坐标 / hide 连带承托件 / 未知槽位
- [x] `execute.test.ts`：4 类新指令成功 + Live2D 拒绝 + 道具加载失败 + 坐标夹取
- [x] `vrm-fit` 镜头 `offsetX`：机位切换按角色走位重新取景 + 单测

## T3 hook 编排

- [x] `directive/sequence.ts`：atMs 定时、失败短路、abort、完成时刻取大、清理定时器
- [x] `use-pet-directive.ts`：预算检查、槽位校验、sequence 编排、门控打断 → `aborted`、stage 桥（rigs + 计划 ref）
- [x] `use-pet-stage-rigs.ts`：camera/lighting preset 状态与 rig 输出
- [x] `pet-stage.tsx`：rigs 下发画布 + hook
- [x] `sequence.test.ts` / `use-pet-directive.test.ts`：completed / aborted / budget / unknown slot
- [x] M1 用例适配 async（execute / hook）

## T4 主进程超时

- [x] `directive/pet-directive.ts`：`directiveTimeoutMs(command)` 替换固定 20s
- [x] `pet-directive.test.ts`：sequence 超时按总时长 + 余量；单步不受影响

## T5 门禁与真机

- [x] `pnpm --filter @wbfm/shared test`（585 用例）
- [x] `pnpm --filter @wbfm/desktop test:unit`（306 用例）
- [x] `pnpm --filter @wbfm/web exec vitest run src/features/pet/stage/directive`（32 用例）
- [x] `pnpm typecheck`
- [x] `pnpm check:lines` / `check:structure`
- [x] 真机：skit sequence（走位→拿杯→放桌→台词）`completed`；camera/lighting 生效且特写对准角色；未知道具 `unknown_capability`；越界走位 `unsupported_avatar`；超 30s 序列 `budget_exceeded`（13/13 PASS）
- [ ] 汇报，等待提交决定（M1 + M2 是否合并提交）
