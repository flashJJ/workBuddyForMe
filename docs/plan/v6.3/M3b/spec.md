# v6.3 M3b 导演台 Spec

> 对应 `docs/plan/v6.3/README.md` §3 P1-1/P1-2/P1-3
> 前置：M3a（能力清单 + 内部工具 + MCP 扩展 + 预算门控）已落地，真机 12/12
> 本里程碑只做三件事：**对话内导演台 UI**、**「她的小节目」编排缓存**、**未知 id 候选自愈**

## 1. 目标与验收

| 编号 | 目标 | 验收 |
|---|---|---|
| P1-1 | 对话页打开「导演台」：能力清单 → 拖入时间轴 → 试演 / 停止 → 存为小节目 / 复制分享卡 | 对话页点「导演」→ 拖 3 步（走位/拿杯/台词）→ 试演，桌宠完整执行；停止可中断；存为小节目后列表可见 |
| P1-2 | 常用 sequence 存为「她的小节目」，`pet_perform(programId)` 可复用 | 存 1 个节目 → 对话工具 / MCP 用 `programId` 调起，回执 `completed`；`pet_capabilities(kind:"programs")` 可枚举 |
| P1-3 | 未知 id 返回最接近的 3 个候选，让模型自我修正一次 | `pet_act` 传错动作 id → 工具输出 `suggestions` 含 ≤3 个候选；`programId` 不存在同理 |

成功口径：导演台产出的 sequence 与智能体工具调用走**同一条** `PetPerformanceCommand` 与同一个回执；不新增第二条执行路径。

## 2. 关键决策

| 决策点 | 结论 |
|---|---|
| 导演台入口 | 对话页顶栏新增「导演」按钮（Clapperboard 图标），点击打开 `PetDirectorDialog`；不新增路由，不改会话模型 |
| 导演台位置 | `apps/web/src/features/pet/director/*` 子域；`chat-page.tsx` 只持有 open 状态并渲染对话框，顶栏加一个按钮 |
| 能力清单来源 | 前端 `GET /api/pet/capabilities`（M3a 已有），不在对话页直接构建注册表，避免把 VRM 注册表打进聊天首屏 |
| 拖入时间轴 | HTML5 DnD（`draggable` + `onDragOver/onDrop`），同时保留「点击添加」；拖拽载荷为 `application/x-wbfm-pet-step` JSON |
| 时间轴口径 | 只存 `directive[]`，`atMs` 由纯函数 `buildTimeline` 按 `estimatePerformanceActionMs` 累积生成；最后一步追加 600ms 收尾；总长超 30s 直接截断并提示 |
| 试演执行 | 新 `POST /api/pet/perform`（本地 token 守卫）→ `services.pet.perform(command)` → M1 指令中继；不绕过预算与门控 |
| 停止 | 新 `POST /api/pet/stop` → `services.pet.stop()` → 桌面控制通道 `{action:'stop'}` → `PetManager.cancelDirective()` 发 `pet:directive-cancel` → 桌宠 `usePetDirective` abort，回执 `aborted/cancelled` |
| 停止的拒绝原因 | `PET_PERFORMANCE_REJECTIONS` **追加** `cancelled`（只增不改；`aborted` 状态沿用） |
| 编排缓存存储 | 复用 `meta` KV 的单条 JSON（`pet.programs.v1`），不新增表/不改 schema 版本（避免 20+ 迁移测试的硬编码版本号扩散）；服务 `createPetProgramService` 同时供 web API 与工具桥 |
| 节目形状 | `{id,name,items,totalMs?,createdAt,updatedAt}`；`items` 复用 `petSequenceStepSchema`，上限 8 步 / 30s / 20 个节目 |
| `pet_perform` 入参 | 改成二选一 union：`{programId}` 或 `{items,totalMs?,interrupt?}`；`programId` 与 `items` 同时出现直接校验失败 |
| 节目枚举 | `pet_capabilities` 输入 `kind` 追加 `programs`；全量查询时附带 `programs` 列表（id/name/durationMs），让模型知道能复用哪些 |
| 候选自愈位置 | 回执 schema 追加可选 `missing:[{kind,id}]`；core 工具与 MCP handler 用 shared 纯函数补 `suggestions`（不塞 200 字 detail 字符串） |
| 候选算法 | 小写归一 + 包含关系优先 + 编辑距离升序，去重后取前 3；节目 id/name 用同一函数 |
| 分享卡 | 纯前端文本卡（标题 + 每步时间/内容），`navigator.clipboard.writeText` + toast；不新增图片/链接服务 |
| 「存为场戏」口径 | 本版本落地为「存为她的小节目」（可执行、可复用）；真正 `scene` 指令执行仍未支持（README P2 留白），不造死数据 |
| 文案 | 导演台内部用中文文案（与 `stage-director-console.tsx` 一致）；顶栏按钮 `title` 用中文，不新增 i18n 键，避免 locale 文件扩散 |
| 权限 | `/api/pet/*` 继续走 `defineRoute` 本地 token 守卫；导演台只对主窗可见 |
| 不做（M3b） | 私聊会话、自由表演开关、场戏 scene 执行、时间轴拖拽缩放/多轨、分享链接服务 |

## 3. 数据与契约

### 3.1 节目

```ts
// packages/shared/src/schemas/pet/performance/program.ts
export const PET_PROGRAM_NAME_MAX_CHARS = 24;
export const PET_PERFORMANCE_MAX_PROGRAMS = 20;

export const petPerformanceProgramSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(PET_PROGRAM_NAME_MAX_CHARS),
  items: z.array(petSequenceStepSchema).min(1).max(PET_PERFORMANCE_MAX_SEQUENCE_ITEMS),
  totalMs: z.number().int().min(0).max(PET_PERFORMANCE_MAX_SEQUENCE_MS).optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
}).strict();

export const petPerformanceProgramInputSchema = z.object({
  name: z.string().trim().min(1).max(PET_PROGRAM_NAME_MAX_CHARS),
  items: z.array(petSequenceStepSchema).min(1).max(PET_PERFORMANCE_MAX_SEQUENCE_ITEMS),
  totalMs: z.number().int().min(0).max(PET_PERFORMANCE_MAX_SEQUENCE_MS).optional(),
}).strict();
```

### 3.2 `pet_perform` 入参 union

```ts
export const petPerformInputSchema = z.union([
  z.object({ programId: idSchema }).strict(),
  z.object({
    items: z.array(petSequenceStepSchema).min(1).max(PET_PERFORMANCE_MAX_SEQUENCE_ITEMS),
    totalMs: z.number().int().min(0).max(PET_PERFORMANCE_MAX_SEQUENCE_MS).optional(),
    interrupt: z.enum(SEQUENCE_INTERRUPT_POLICIES).optional(),
  }).strict(),
]);
```

JSON Schema 同步：`pet_perform` 增加 `programId`（`minLength:1,maxLength:64`），`items` 不再 required；描述说明「二选一」。

### 3.3 回执补 `missing`

```ts
missing: z.array(z.object({
  kind: z.enum(['motion','pose','prop','scene','camera','lighting','expression']),
  id: z.string().trim().min(1).max(80),
}).strict()).max(16).optional()
```

桌宠窗 `runDirective` 在 `findMissingCapabilities` 非空时把 `missing` 放进 `PetDirectiveOutcome`，回执原样透出。

### 3.4 候选

```ts
// packages/shared/src/schemas/pet/capabilities/suggest.ts
export function closestIds(values: readonly string[], query: string, limit = 3): string[];
export function suggestCapabilityIds(
  manifest: PetCapabilityManifest,
  missing: readonly { kind: MissingCapabilityKind | 'slot'; id: string }[],
  limit = 3,
): Array<{ kind: string; id: string; candidates: string[] }>;
```

## 4. 执行链路

### 4.1 试演

```text
导演台「试演」
  → buildTimeline(steps)（纯函数，算 atMs/totalMs）
  → POST /api/pet/perform { command }
  → web container deps.pet.perform
  → PetChannelClient.command({action:'perform'})
  → 桌面 PetManager.performDirective（M1 relay）
  → 桌宠 usePetDirective（门控/预算/清单/执行）
  → receipt 原路返回 → 对话框状态条
```

### 4.2 停止

```text
导演台「停止」
  → POST /api/pet/stop
  → deps.pet.stop()
  → PetChannelClient.command({action:'stop'})
  → pet-channel case 'stop' → PetManager.cancelDirective()
  → win.webContents.send('pet:directive-cancel')
  → usePetDirective：active.abort('cancelled','用户停止了试演')
  → 回执 aborted/cancelled → relay confirm → 原 perform Promise 结束
```

### 4.3 节目复用

```text
对话工具 / MCP pet_perform({programId})
  → programService.get(programId)
  → 命中：toProgramDirective(program) → perform
  → 未命中：输出 { reason:'unknown_capability', missing:[{kind:'program',id}], suggestions:[...] }
```

## 5. 文件与改动

### 5.1 新增

| 文件 | 内容 |
|---|---|
| `packages/shared/src/schemas/pet/performance/program.ts` | 节目 schema / 输入 / 上限 |
| `packages/shared/src/schemas/pet/capabilities/suggest.ts` | 编辑距离候选（能力 + 节目） |
| `packages/shared/src/schemas/pet/capabilities/suggest.test.ts` | 包含优先/距离排序/去重/上限 |
| `packages/shared/src/schemas/pet/performance/program.test.ts` | 节目校验/上限/时间轴 |
| `packages/core/src/pet/program-service.ts` | list/get/save/remove + 20 条上限 + 坏 JSON 跳过（meta KV） |
| `packages/core/src/pet/program-service.test.ts` | 存取/同名覆盖/超限/坏 JSON 跳过 |
| `apps/web/src/app/api/pet/perform/route.ts` | POST 试演（token 守卫） |
| `apps/web/src/app/api/pet/stop/route.ts` | POST 停止 |
| `apps/web/src/app/api/pet/programs/route.ts` | GET 列表 / POST 保存 |
| `apps/web/src/app/api/pet/programs/[id]/route.ts` | DELETE 删除 |
| `apps/web/src/features/pet/director/index.ts` | 子域 barrel（只导出对话框与纯函数） |
| `apps/web/src/features/pet/director/pet-director-dialog.tsx` | 对话框骨架：清单 / 时间轴 / 页脚动作 |
| `apps/web/src/features/pet/director/pet-director-palette.tsx` | 分组清单 + 搜索 + 拖拽源 |
| `apps/web/src/features/pet/director/pet-director-timeline.tsx` | 时间轴列表 + 放置区 + 步内参数 |
| `apps/web/src/features/pet/director/palette-entries.ts` | 清单 → 可添加条目（纯函数） |
| `apps/web/src/features/pet/director/palette-entries.test.ts` | 分组/默认指令/搜索过滤 |
| `apps/web/src/features/pet/director/timeline.ts` | 增删移动 + atMs 累积 + 分享卡文本（纯函数） |
| `apps/web/src/features/pet/director/timeline.test.ts` | atMs/超长截断/增删/卡片文本 |
| `apps/web/src/features/pet/director/use-director-manifest.ts` | 拉 `/api/pet/capabilities` |
| `apps/web/src/features/pet/director/use-director-programs.ts` | 节目列表/保存/删除（fetch + 本地刷新） |
| `apps/web/src/features/pet/director/use-director-preview.ts` | 试演/停止状态机（idle/running/result） |

### 5.2 修改

| 文件 | 改动 |
|---|---|
| `packages/shared/src/schemas/pet/performance/directives.ts` | 无（保持 M0 冻结）；节目与候选在新文件 |
| `packages/shared/src/schemas/pet/performance/receipt.ts` | 追加 `missing` 可选数组 |
| `packages/shared/src/schemas/pet/performance/constants.ts` | 追加 `cancelled` 拒绝原因 |
| `packages/shared/src/schemas/pet/performance/index.ts` | 导出 program |
| `packages/shared/src/schemas/pet/performance/tool-inputs.ts` | `pet_perform` union（programId / items）；`filterPetCapabilityManifest` 增加 `programs` 入参与 `kind:'programs'`；`petCapabilitiesInputSchema.kind` 追加 `programs` |
| `packages/shared/src/schemas/pet/performance/tool-schemas.ts` | `pet_perform` 增 `programId`、取消 `items` required；更新描述；`pet_capabilities` kind 枚举 |
| `packages/shared/src/schemas/pet/capabilities/index.ts` | 导出 `suggest` |
| `packages/shared/src/schemas/pet-mcp.ts` | `petCommandRequestSchema` 增 `stop`；`perform` 描述改 12 工具口径不变；响应不变 |
| `packages/shared/src/pet/directive.ts` | 新增 `PET_DIRECTIVE_CANCEL_CHANNEL = 'pet:directive-cancel'` |
| `packages/shared/src/pet.ts` | 导出 cancel 通道 |
| `packages/shared/src/pet/bridge.ts` | `WbfmPetBridge` 增 `onDirectiveCancel(cb): () => void` |
| `packages/core/src/pet/index.ts` | 导出 `createPetProgramService` 与类型 |
| `packages/core/src/tools/types.ts` | `PetToolBridge` 增 `programs?: PetProgramStore`、`stop?: () => Promise<void>` |
| `packages/core/src/tools/pet/perform-tools.ts` | `pet_perform` 解析 programId；`runCommand` 对 `unknown_capability` 补 `suggestions`；`pet_capabilities` 带节目 |
| `packages/core/src/tools/pet/perform-tools.test.ts` | 节目复用/缺失候选/停止透出 |
| `packages/core/src/mcp/server/pet-tools.ts` | `createPetToolHandlers` 增 programs；`pet_perform` 节目分支；回执补 suggestions |
| `packages/core/src/mcp/server/pet-context.ts` | deps 增 `programs` |
| `packages/core/src/mcp/server/pet-tools.test.ts` | 节目/候选/13 个工具顺序不变 |
| `apps/desktop/src/preload/index.ts` | 订阅 `pet:directive-cancel`（字面通道名，sandbox 安全） |
| `apps/desktop/src/main/pet/pet-manager.ts` | `cancelDirective(): boolean`（仅 busy 时转发） |
| `apps/desktop/src/main/pet/mcp/pet-channel.ts` | `PetCommandTarget.cancelDirective`；case `'stop'` |
| `apps/desktop/src/main/pet/mcp/pet-channel.test.ts` | stop 分支 |
| `apps/desktop/src/main/pet/directive/pet-directive.ts` | `cancel` 语义不变；新增 `hasPending` 供 stop 判定（或复用 `busy`） |
| `apps/web/src/features/pet/capabilities/performance-bridge.ts` | 接收 `{ programs }`；实现 `programs` 与 `stop()` |
| `apps/web/src/features/pet/stage/directive/use-pet-directive.ts` | 回执带 `missing`；订阅 cancel 并 abort |
| `apps/web/src/features/pet/stage/directive/execute.ts` | `PetDirectiveOutcome` 增 `missing?` |
| `apps/web/src/lib/server/container.ts` | `deps.pet = createPetPerformanceBridge({ programs: createPetProgramService({ db }) })` |
| `apps/web/src/app/api/pet/mcp/route.ts` | 注入 `programs`（`getServices().db`） |
| `apps/web/src/features/chat/page/chat-header.tsx` | 新增 `onOpenDirector` 与「导演」按钮 |
| `apps/web/src/features/chat/page/chat-page.tsx` | `directorOpen` 状态 + 渲染 `PetDirectorDialog` |

## 6. UI 细节（导演台）

- 尺寸：`max-w-[960px]`、内容高 `70vh`；左右两栏（清单 300px / 时间轴自适应）。
- 清单分组：动作 / 姿势 / 表情 / 道具 / 走位 / 镜头 / 灯光 / 台词；顶部搜索框按 id 过滤。
- 道具条目默认 `attach`；时间轴里该步出现动作下拉（attach/detach/place/show/hide/use）与手别（left/right/both）。
- 走位条目来自 `manifest.stage.slots`，默认 `facing:'camera'`；镜头/灯光直接映射 preset。
- 时间轴每步显示：`#序号`、`起止 ms`、中文摘要、上移/下移/删除；拖入位置追加到末尾（不插入指定位置，避免多轨交互）。
- 页脚：`试演`（空时间轴禁用）、`停止`（运行中显示）、`清空`、节目名输入 + `存为小节目`、`复制分享卡`、状态行（`completed` / `rejected:quiet` / `aborted:cancelled` + detail）。
- 节目区：对话框底部「她的小节目」列表，支持 `装入`（覆盖当前时间轴）与 `删除`。
- 提示：总时长超过 30s 时按钮禁用并显示「超时，请删减步骤」。

## 7. 验证

```powershell
pnpm --filter @wbfm/shared test
pnpm --filter @wbfm/core test
pnpm --filter @wbfm/database test
pnpm --filter @wbfm/desktop test:unit
pnpm --filter @wbfm/web test
pnpm typecheck
pnpm check:lines
pnpm check:structure
```

真机（dev Electron 已在后台跑）：

1. 对话页顶栏「导演」→ 面板打开，清单显示 digest 版本。
2. 拖「走位/道具/台词」3 步 → 试演 → 桌宠执行，状态行 `completed`。
3. 试演中点停止 → 状态行 `aborted / cancelled`，桌宠停止后续步骤。
4. 存为小节目 → 列表出现；MCP `pet_perform({programId})` 返回 `completed`。
5. `pet_act` 传 `id:"wav"` → 输出含 `suggestions`（≤3），模型可二次调用成功。
6. 截图：导演台空态、时间轴 3 步、试演回执、节目列表。

## 8. 不做

- 私聊会话 / `kind:'pet'`（M4）。
- `scene` 指令执行与「存为场戏」真实落盘（P2 留白，本版以节目替代）。
- 时间轴缩放、多轨、拖拽排序插入点、录制导出。
- 分享卡图片化/外链服务。
