# v6.3 M3 智能体接线 Spec

> 对应 `docs/plan/v6.3/README.md` §3 P0-1/P0-3、§6 M3
> 前置：M1 通道、M2 道具与舞台已落地（真机 13/13）
> 拆分：**M3a（本里程碑执行）** = 能力清单 + 内部工具 + MCP 扩展 + 预算门控；**M3b（后续）** = 导演台 P1

## 1. 目标

让智能体（对话里的她、外部 Pet MCP 客户端）按能力清单导戏：

1. `pet_capabilities` 先查清单（动作/姿势/表情/道具/场戏/舞台/上限）。
2. 单步：`pet_act`（动作/姿势/表情）、`pet_prop`（拿/放/收/用）、`pet_stage`（走位/镜头/灯光）、`pet_say`。
3. 编排：`pet_perform`（≤8 步、≤30s 的 sequence）。
4. 所有失败回可读原因（回执枚举），服务端做预算与轮次配额。

验收：对话/工具链触发表演 → 桌宠完整执行；MCP `tools/list` 12 个工具（旧 7 + 新 5）；失败原因可审计。

## 2. 关键决策

| 决策点 | 结论 |
|---|---|
| 内部工具位置 | `packages/core/src/tools/pet/*`，注册进 `ALL_TOOLS`；参数校验复用 shared 的 tool-inputs |
| 工具注入 | `ServiceDeps.pet` 存在时在 `buildTools` 自动注入 6 个宠物工具（同 memory 工具模式，不改助手白名单）；`listDebugTools` 可见 |
| 执行桥 | `ToolContext.pet`（每轮新建 budget）→ web 容器注入 `{ capabilities(), perform() }`；`perform` 走 `PetChannelClient.command({action:'perform'})` |
| 能力清单真源 | 继续由 web `getPetCapabilityManifest()` 构建（注册表真源），core 不复制注册表；MCP 路由把 `capabilities` 作为 provider 注入 |
| 桌面通道 | `petCommandRequestSchema` 新增 `perform`（携带 `PetPerformanceCommand`）；响应增加可选 `receipt`；`PetManager.performDirective` 复用 M1 relay |
| 内部工具集 | `pet_capabilities` / `pet_say` / `pet_act` / `pet_prop` / `pet_stage` / `pet_perform` |
| MCP 工具集 | 旧 7 个语义不变；新增 `pet_capabilities` / `pet_act` / `pet_prop` / `pet_stage` / `pet_perform`（共 12） |
| `pet_perform` 形状 | sequence：`{ items:[{atMs,directive}], totalMs?, interrupt? }`；directive 为 M0 `PetPerformanceAction`；scene 仍不支持 |
| 预算 | 每轮表演类工具 ≤3 次（`PET_PERFORMANCE_MAX_CALLS_PER_TURN`）；sequence ≤1 段且过 `checkPerformanceBudget`；`pet_capabilities` 不占配额 |
| 门控 | quiet/sleeping/dnd 仍由桌宠渲染层单点拒绝（M1/M2）；工具原样透出回执原因；桌宠未开时通道回 `channel_offline` |
| 背对唤醒 | 任何通过校验的表演指令执行前调用 `faceAway.wake()`；避免 75s 无互动背对时智能体导戏只看到背影 |
| dev 数据根 | Electron 45 在 `electron .` 下 `app.isPackaged` 仍为 true；`resolveComputerChannelFile` 增加 `WBFM_DEV/defaultApp` 判据，开发态通道/端点写回 `~/.workbuddy-for-me`，与 Web 同根（否则 Pet MCP 在 dev 下不可用） |
| 权限分级 | 工具标 `read`（同 `todo_write`：可逆、非破坏），不触发 HITL |
| 回执口径 | `completed` → 工具 `ok:true`；`rejected/aborted` → `ok:false` 且输出回执 JSON；MCP 转 `isError:true` |
| 超时 | 工具新增可选 `timeoutMs`（`pet_perform` = 30s + 5s）；控制通道 perform 请求超时统一为 `PET_PERFORM_REQUEST_TIMEOUT_MS`（35s），并透传工具中断信号 |
| 调试台 | `createDebugToolContext` 注入 `pet` 桥（独立配额），设置页「试跑」可验证 pet_* 工具 |
| 能力清单过滤 | 入参 `{kind?, query?, limit?, offset?}`；按 id 子串过滤并分页；返回 `version/digest` |
| 能力 API | `GET /api/pet/capabilities`，`defineRoute`（Electron 托管 token 守卫），返回完整清单 |
| 兼容 | 旧 7 个 MCP 工具行为/参数不变；新增工具只增不改 |
| 不做（M3a） | 导演台 UI、私聊会话、场戏 `scene` 执行、主动自主表演开关（M4 与私聊一起） |

## 3. 执行链路

```text
对话工具 / MCP
  → shared tool-inputs（zod 校验 + 转成 M0 指令）
  → core pet 工具（预算/配额）
  → web PetPerformanceBridge（manifest + PetChannelClient）
  → HTTP /pet/command { action:'perform', command }
  → desktop PetChannelHandlers → PetManager.performDirective
  → PetDirectiveRelay（M1）→ 桌宠窗执行（M1/M2）→ 回执原路返回
```

## 4. 文件与改动

### 新增

| 文件 | 内容 |
|---|---|
| `packages/shared/src/schemas/pet/performance/tool-inputs.ts` | 6 个工具入参 zod、JSON Schema、描述、`toPetDirective()`、清单过滤 |
| `packages/shared/src/schemas/pet/performance/tool-inputs.test.ts` | 参数映射/非法参数/清单过滤 |
| `packages/core/src/tools/pet/perform-tools.ts` | 6 个内部工具 + 预算消费 |
| `packages/core/src/tools/pet/perform-tools.test.ts` | 成功/拒绝透出/预算/配额/能力清单 |
| `apps/web/src/features/pet/capabilities/performance-bridge.ts` | 清单 + 通道执行桥 |
| `apps/web/src/app/api/pet/capabilities/route.ts` | 本地 token 守卫的清单接口 |
| `docs/plan/v6.3/M3/spec.md` / `tasks.md` | 本文档 |

### 修改

| 文件 | 改动 |
|---|---|
| `packages/shared/src/schemas/pet-mcp.ts` | 工具名单扩到 12；新增 5 个 input schema/描述；`petCommandRequestSchema` 增 `perform`；响应增 `receipt` |
| `packages/shared/src/schemas/pet/performance/directives.ts` | 导出 move 目标/朝向 schema 供 tool-inputs 复用 |
| `packages/shared/src/schemas/pet/performance/index.ts` | 导出 tool-inputs |
| `packages/core/src/tools/types.ts` | `ToolContext.pet`（桥 + 每轮 budget） |
| `packages/core/src/services/base/deps.ts` | `ServiceDeps.pet` |
| `packages/core/src/tools/tool-runtime.ts` | 注册工具、`createContext` 注入 budget、`deps.pet` 时自动注入 |
| `packages/core/src/mcp/server/pet-tools.ts` | 新工具 handlers（perform/act/prop/stage/capabilities） |
| `packages/core/src/mcp/server/pet-context.ts` | 注入 `capabilities` provider |
| `packages/core/src/mcp/index.ts` / `pet/index.ts` | 导出新类型与工具 |
| `apps/desktop/src/main/pet/mcp/pet-channel.ts` | `perform` case：生成 requestId → relay → 响应带 receipt |
| `apps/desktop/src/main/config.ts` | 开发态数据根判据（WBFM_DEV / defaultApp），修复 dev 下通道与 Web 不同根 |
| `apps/web/src/features/pet/stage/directive/use-pet-directive.ts` | 执行前 `wake()` 唤醒背对状态 |
| `apps/web/src/features/pet/stage/use-pet-face-away.ts` | 返回 `{ away, wake }`，供外部表演主动唤醒 |
| `apps/web/src/lib/server/container.ts` | `deps.pet = createPetPerformanceBridge()` |
| `apps/web/src/app/api/pet/mcp/route.ts` | 注入 `getPetCapabilityManifest` |
| `packages/core/src/mcp/server/pet-tools.test.ts` | 12 工具断言 + 新工具映射/失败透出 |

## 5. 验证

```powershell
pnpm --filter @wbfm/shared test
pnpm --filter @wbfm/core test
pnpm --filter @wbfm/desktop test:unit
pnpm typecheck
pnpm check:lines
pnpm check:structure
```

真机：

1. `tools/list` 返回 12 个工具（旧 7 个不变）。
2. `pet_capabilities` 返回清单与 digest。
3. `pet_perform` 发 skit sequence → `completed`，桌宠走位/拿杯/放桌/台词。
4. `pet_act` 未知动作 → `isError` + `unknown_capability`。
5. 连续第 4 次表演类调用（内部工具）→ 配额拒绝（单测覆盖）。

## 6. 不做

- P1 导演台（时间轴/试演/存为场戏）→ M3b。
- `scene` 指令执行与场戏工具。
- 私聊会话与“允许自由表演”自主开关（M4）。
