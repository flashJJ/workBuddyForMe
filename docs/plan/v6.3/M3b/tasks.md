# v6.3 M3b 导演台 Tasks

> 依赖顺序执行；每个任务完成后跑对应包的测试，最后统一跑门禁。

## T1 共享契约：节目 + 候选 + 停止原因

- [x] `packages/shared/src/schemas/pet/performance/program.ts`：`petPerformanceProgramSchema`、`petPerformanceProgramInputSchema`、`PET_PROGRAM_NAME_MAX_CHARS=24`、`PET_PERFORMANCE_MAX_PROGRAMS=20`
- [x] `program.test.ts`：合法/超 8 步/超 30s/名称超长/atMs 递增
- [x] `constants.ts`：拒绝原因追加 `cancelled`
- [x] `receipt.ts`：追加可选 `missing`（≤16，kind 枚举来自 `MissingCapabilityKind`）
- [x] `capabilities/suggest.ts`：`closestIds` + `suggestCapabilityIds`
- [x] `suggest.test.ts`：包含优先、编辑距离、去重、limit=3、空清单
- [x] `performance/index.ts`、`capabilities/index.ts` 导出
- [x] `tool-inputs.ts`：`petPerformInputSchema` 改 union（programId / items）；`petCapabilitiesInputSchema.kind` 加 `programs`；`filterPetCapabilityManifest(manifest, input, programs?)`
- [x] `tool-inputs.test.ts`：programId、互斥、programs 过滤
- [x] `tool-schemas.ts`：`pet_perform` JSON Schema 增 `programId`、`items` 非必填；`pet_capabilities` kind 枚举；描述更新
- [x] `pet-mcp.ts`：`stopCommand`；`petCommandRequestSchema` 并入
- [x] `pet/directive.ts` + `pet.ts`：`PET_DIRECTIVE_CANCEL_CHANNEL`
- [x] `pet/bridge.ts`：`onDirectiveCancel`
- [x] `pnpm --filter @wbfm/shared test`

## T2 节目服务（meta KV）

- [x] `packages/core/src/pet/program-service.ts`：`list/get/save/remove`；保存前 zod 校验；同名覆盖；超过 20 条拒绝；坏 JSON 跳过
- [x] `program-service.test.ts`
- [x] `packages/core/src/pet/index.ts` 导出
- [x] `pnpm --filter @wbfm/core test`

## T3 停止通道（桌面 + 桌宠窗）

- [x] preload：`onDirectiveCancel` 订阅 `pet:directive-cancel`
- [x] `PetManager.cancelDirective()`：桌宠未开返回 false；relay 非 busy 返回 false；否则 send 并返回 true
- [x] `PetCommandTarget.cancelDirective`；`pet-channel.ts` case `'stop'`
- [x] `pet-channel.test.ts`：stop 成功 / 未开 409
- [x] `execute.ts`：`PetDirectiveOutcome` 增 `missing?`
- [x] `use-pet-directive.ts`：missing 透出；订阅 cancel → `active.abort('cancelled','用户停止了试演')`
- [x] `use-pet-directive.test.ts`：missing 回执、cancel 中断
- [x] `pnpm --filter @wbfm/desktop test:unit`

## T4 工具与 MCP：programId + 候选自愈

- [x] `tools/types.ts`：`PetProgramStore`、`PetToolBridge.programs?`、`stop?`
- [x] `perform-tools.ts`：`pet_perform` 解析 programId（缺失 → `unknown_capability` + 节目候选）；`runCommand` 遇 `unknown_capability` 且有 `missing` → 输出补 `suggestions`；`pet_capabilities` 带 `programs`
- [x] `perform-tools.test.ts`：programId 成功/缺失/候选、仍受预算与门限
- [x] `mcp/server/pet-tools.ts` + `pet-context.ts`：注入 programs；同上节目分支与候选
- [x] `pet-tools.test.ts`：工具顺序 12 不变、节目分支、候选
- [x] `pnpm --filter @wbfm/core test`

## T5 Web 服务端桥与 API

- [x] `performance-bridge.ts`：`createPetPerformanceBridge({ programs? })`；`stop()` 发 `{action:'stop'}`
- [x] `container.ts`：注入 `createPetProgramService({db})`
- [x] `api/pet/perform/route.ts`：POST `petPerformanceCommandSchema` → `services.pet.perform` → `{receipt}`
- [x] `api/pet/stop/route.ts`：POST → `services.pet.stop?.()`；未接线 503
- [x] `api/pet/programs/route.ts`：GET 列表 / POST 保存（`petPerformanceProgramInputSchema`）
- [x] `api/pet/programs/[id]/route.ts`：DELETE
- [x] `api/pet/mcp/route.ts`：注入 programs
- [x] 路由单测（如仓库已有 route 测试模式则补；否则由 T7 真机覆盖）

## T6 导演台 UI

- [x] `timeline.ts`：`appendStep/removeStep/moveStep/updateStep`、`buildTimeline`（atMs 累积、30s 截断）、`formatProgramCard`
- [x] `timeline.test.ts`
- [x] `palette-entries.ts`：manifest → 分组条目 + 默认指令 + 搜索
- [x] `palette-entries.test.ts`
- [x] `use-director-manifest.ts` / `use-director-programs.ts` / `use-director-preview.ts`
- [x] `pet-director-palette.tsx`：分组、搜索、点击 + 拖拽源
- [x] `pet-director-timeline.tsx`：放置区、步内道具参数、上移/下移/删除
- [x] `pet-director-dialog.tsx`：两栏布局、试演/停止、存为小节目、节目列表、分享卡、状态行
- [x] `chat-header.tsx` 加「导演」按钮与 `onOpenDirector`
- [x] `chat-page.tsx` 渲染对话框
- [x] `pnpm --filter @wbfm/web test`

## T7 门禁与真机

- [x] `pnpm typecheck`
- [x] `pnpm check:lines`（新文件 ≤300 行）
- [x] `pnpm check:structure`（director 子域只经 barrel 被 chat 引用）
- [x] 真机：导演台打开 → 3 步试演 → 停止 → 存节目 → `programId` 复用 → 错误 id 候选
- [x] 截图：空态、3 步时间轴、试演回执、节目列表
- [x] 汇总结果，询问 M3a + M3b 是否合并提交
