# v6.3 M1 任务清单

> 对应 `spec.md`；T1 契约 → T2 主进程 → T3 preload → T4 渲染层 → T5 门禁。

## T1 通道契约

- [x] `packages/shared/src/pet/directive.ts`：三个通道名 + `PET_DIRECTIVE_TIMEOUT_MS`
- [x] `pet/bridge.ts`：主窗 `perform`、桌宠窗 `onDirective` / `reportDirectiveReceipt`
- [x] `pet.ts` 导出通道常量与 performance 请求/回执类型

## T2 主进程中继

- [x] `directive/pet-directive.ts`：`PetDirectiveRelay`（校验 / busy / 转发 / 回执 / 超时 / 取消）
- [x] `pet-ipc.ts`：`pet:directive` invoke（仅主窗）+ `pet:directive-receipt`（仅桌宠窗）
- [x] `pet-manager.ts`：relay 接线，关窗时以 `aborted/channel_offline` 结束
- [x] `directive/pet-directive.test.ts`：成功 / busy / 离线 / 非法 / 超时 / 取消
- [x] `directive/pet-ipc-directive.test.ts`：主窗/桌宠窗权限边界

## T3 preload

- [x] `preload/index.ts`：`perform` / `onDirective` / `reportDirectiveReceipt`（沙箱内联通道名）

## T4 桌宠执行器

- [x] `execute.ts`：say / expression / motion / pose → 控制器调用与失败原因
- [x] `use-pet-directive.ts`：订阅、quiet/sleeping/dnd 门控、能力清单校验、回执
- [x] `pet-stage.tsx` 挂载 hook
- [x] 单测：执行器 4 类成功/失败 + hook 回执与拒绝

## T5 门禁

- [x] `pnpm --filter @wbfm/shared test`（581 用例）
- [x] `pnpm --filter @wbfm/desktop test:unit`（305 用例）
- [x] `pnpm --filter @wbfm/web exec vitest run src/features/pet/stage/directive`
- [x] `pnpm typecheck`
- [x] `pnpm check:lines` / `check:structure`
- [x] 真机验证：say/expression/motion/pose = completed；未知动作 = unknown_capability；lighting = unsupported_avatar（M1 范围外）；并发第二条 = busy；关宠后 = channel_offline；气泡显示台词
- [x] 汇报，等待提交决定
