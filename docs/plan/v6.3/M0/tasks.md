# v6.3 M0 任务清单

> 对应 `spec.md`；执行顺序自上而下，T4/T5 依赖 T1–T3。
> 开工前置：先修 v6.2 遗留的三个运行时缺陷（T0）。

## T0 遗留缺陷（开工前置）

- [x] `VrmPropLayer.hide` 取消加载中的手持请求（`requested`），收场后道具不复活
- [x] `VrmStageStance` 关闭时把上腿还原绑定姿态；只在关闭当帧复位一次
- [x] `VrmSeating` 淡出到 0 后把腿骨还原绑定姿态，不再停在半坐姿
- [x] `useScriptProps.clear`：收场/重播把手持件切 detach、场景件切 hide 并清空共享计划
- [x] `useStageScript` 在剧本结束、换场、重播、舞台卸载时调用 clear
- [x] 回归单测：`vrm-prop-layer` / `vrm-stage-stance` / `vrm-seating` / `use-script-props`

## T1 表演指令契约

- [x] 新建 `packages/shared/src/schemas/pet/performance.ts`
- [x] 常量：拒绝原因、say 上限、sequence 预算、默认动作时长、回执状态
- [x] schema：say / expression / motion / pose / prop / move / camera / lighting / scene / sequence
- [x] schema：`petPerformanceRequestSchema`、`petPerformanceReceiptSchema`（状态与 reason 一致、时间顺序）
- [x] 纯函数：`estimatePerformanceActionMs`、`sequenceDirectiveDurationMs`、`checkPerformanceBudget`
- [x] 单测 `performance.test.ts`（合法 3 步 sequence + 6 类非法输入 + 回执规则 + 预算）
- [x] 超 300 行后拆为 `pet/performance/{constants,directives,receipt,budget}.ts`

## T2 能力清单契约

- [x] 新建 `packages/shared/src/schemas/pet/capabilities.ts`
- [x] 清单 schema（motions/poses/expressions/props/scenes/stage/say/limits）
- [x] `buildPetCapabilityManifest`：归一化 + 唯一性/道具引用校验 + FNV-1a digest
- [x] `findMissingCapabilities`：motion/pose/prop/scene/camera/lighting/expression 七类
- [x] 单测 `capabilities.test.ts`（构建、digest 稳定、重复 id、未知道具、缺失能力）
- [x] 超 300 行后拆为 `pet/capabilities/{schema,build,missing}.ts`

## T3 导出面

- [x] `packages/shared/src/schemas/pet/index.ts` 追加 re-export
- [x] `packages/shared/src/schemas/index.ts` 追加两个模块导出
- [x] `pnpm --filter @wbfm/shared typecheck`

## T4 运行时清单

- [x] 新建 `apps/web/src/features/pet/capabilities/manifest.ts`
- [x] 采集 `MOTIONS` / `POSES`（`@wbfm/motion`）、`PROPS`、`BUILT_IN_SCENES`、`CAMERA_RIG_VIEWS`、`STAGE_LIGHTING_RIGS`、`STAGE_SLOT_POINTS`
- [x] 场戏时长：`compilePerformanceScore(scene).durationMs` 与末拍取大，下限 1s
- [x] `getPetCapabilityManifest()` 结果缓存
- [x] 新增轻量入口 `apps/web/src/features/avatar/registry/index.ts`（不拉起渲染层）

## T5 一致性检查

- [x] 新建 `apps/web/src/features/pet/capabilities/manifest.test.ts`
- [x] 七类清单与注册表集合相等
- [x] 场戏引用的道具全部可解析
- [x] digest 稳定、`findMissingCapabilities` 对未知 id 返回命中

## T6 门禁

- [x] `pnpm --filter @wbfm/shared test`（78 文件 / 581 用例）
- [x] `pnpm --filter @wbfm/web exec vitest run src/features/pet/capabilities`
- [x] `pnpm typecheck`
- [x] `pnpm check:lines`
- [x] `pnpm check:structure`（说明：`avatar/vrm` 存量 14 已登记基线）
- [x] `pnpm check:cycles` / `pnpm check:exports` / `pnpm check:bug-regression`
- [x] `pnpm --filter @wbfm/shared lint` / `pnpm --filter @wbfm/web lint`
- [x] 汇报结果，等待用户决定是否提交
