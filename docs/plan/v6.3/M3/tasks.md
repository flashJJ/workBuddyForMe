# v6.3 M3 任务清单

> 对应 `spec.md`；T1 共享契约 → T2 core 工具 → T3 桌面通道 → T4 web 接线 → T5 门禁与真机。

## T1 共享契约

- [x] `pet/performance/tool-inputs.ts`：6 工具 zod + 指令转换 + 清单过滤
- [x] `pet/performance/tool-schemas.ts`：JSON Schema + 描述（模型可见声明）
- [x] `directives.ts` 导出 move 目标/朝向 schema
- [x] `pet-mcp.ts`：工具名单 12、perform 命令、响应 receipt
- [x] 单测：参数映射、非法参数、清单过滤

## T2 core 工具

- [x] `tools/types.ts` / `services/base/deps.ts`：`ToolContext.pet` / `ServiceDeps.pet`
- [x] `tools/pet/perform-tools.ts`：6 工具 + 每轮预算（≤3 次、≤1 段 sequence）
- [x] `tool-runtime.ts`：注册、自动注入、budget 每轮新建
- [x] `mcp/server/pet-tools.ts` / `pet-context.ts`：5 个 MCP 工具 + capabilities provider
- [x] 单测：成功、拒绝透出、预算、配额、未知动作、清单（core 2297 用例通过）

## T3 桌面通道

- [x] `pet-channel.ts`：`perform` action → `performDirective` → 响应 receipt
- [x] `pet-channel.test.ts`：成功回执、桌宠关闭 409
- [x] `config.ts`：修复 Electron 45 dev 态 `isPackaged=true` 导致的数据根分叉
- [x] 渲染层：表演指令执行前 `wake()` 唤醒背对状态 + 单测

## T4 web 接线

- [x] `performance-bridge.ts`：`capabilities()` + `perform()`
- [x] `capabilities/index.ts`：子域 barrel（结构门禁）
- [x] `container.ts`：`deps.pet`
- [x] `api/pet/capabilities/route.ts`：token 守卫
- [x] `api/pet/mcp/route.ts`：注入 capabilities provider

## T5 门禁与真机

- [x] shared 592 / core 2297 / desktop 307 / web 指令域 37 用例
- [x] `pnpm typecheck` / `check:lines` / `check:structure`
- [x] 真机 MCP：12 工具、capabilities（digest 5aa7a41a）、perform skit `completed`、未知动作 isError、camera close、旧 pet_say 兼容
- [x] 真机内部工具：`/api/tools/debug` 调 `pet_capabilities` / `pet_perform` 均成功（同一桥与配额）
- [x] 验收期间临时关闭勿扰并在结束后恢复；结果 12/12 PASS
- [ ] 汇报，等待提交决定
