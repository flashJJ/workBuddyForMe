# v6.3 M0 契约冻结 Spec

> 状态：待审批
> 对应版本方案：`docs/plan/v6.3/README.md` §3 P0-1 / P0-2 / §6 M0

## 1. 目标

冻结「桌宠表演能力化」的四份契约，供 M1 通道、M2 执行器、M3 工具面直接消费：

1. **能力清单** `PetCapabilityManifest`：动作 / 姿势 / 表情 / 道具 / 场戏 / 舞台 / 台词上限。
2. **统一表演指令** `PetPerformanceCommand`：say / expression / motion / pose / prop / move / camera / lighting / scene / sequence。
3. **回执** `PetPerformanceReceipt`：completed / rejected / aborted + 拒绝原因枚举。
4. **预算口径**：单段 sequence ≤ 30s、≤ 8 步、单轮 ≤ 3 次调用。

本里程碑不接 IPC、不写执行器、不加 MCP 工具（M1–M3）。

## 2. 关键决策

| 决策点 | 结论 | 理由 |
|---|---|---|
| 契约位置 | `packages/shared/src/schemas/pet/performance.ts`、`capabilities.ts` | 与既有 `pet/commands.ts`、`pet-mcp.ts` 同域；主进程/渲染层/核心共用 |
| 导出面 | `schemas/pet/index.ts` 汇总；`schemas/index.ts` 追加 `export * from './pet/performance'`、`'./pet/capabilities'` | 不把 `pet/commands` 全量并入根 barrel，避免公开面意外扩散 |
| 指令判别 | 单条指令用 `z.union`（strict 对象），不用 `discriminatedUnion` | scene 需要 `sceneId` / 内联 `beats` 二选一，对象需 refine |
| sequence 嵌套 | 禁止 sequence 内再嵌 sequence | 避免递归与预算口径分叉；现有 `SEQUENCE_MAX_STEPS = 8` 直接复用上限 |
| say 上限 | 本地常量 120 字符，与 `PET_SAY_MAX_LENGTH` 相等（单测锁死） | 避免 `pet/performance.ts` ↔ `pet-mcp.ts` 循环依赖 |
| 时长估算 | 无法从指令推导的动作时长取 `PET_PERFORMANCE_DEFAULT_MOTION_MS = 2000`，允许调用方注入 `motionMs` | 预算检查必须纯函数、可测 |
| 清单版本号 | `version: 1`（schema 版本）+ `digest`（FNV-1a 32 位，8 位 hex，对 id/时长排序后序列化） | 智能体缓存失效只看 digest；构建确定性、无时间戳 |
| 一致性检查 | 放在 `apps/web` 单测（真实注册表 → 清单 → 与注册表逐项比对） | 注册表在 web/motion 包，shared 不能反向依赖 |
| 未知 id 判定 | `findMissingCapabilities(command, manifest)` 纯函数，M1 直接映射 `unknown_capability` | 契约层先给出「是否未知」结论，执行器不重复查表 |

## 3. 契约形状

### 3.1 指令（`performance.ts`）

```ts
type PetPerformanceCommand =
  | { kind: 'say'; text: string; durationMs?: number; expression?: ExpressionTag; tts?: boolean }
  | { kind: 'expression'; tag: ExpressionTag; intensity?: number; holdMs?: number }
  | { kind: 'motion'; id: string; fadeMs?: number; loop?: boolean }
  | { kind: 'pose'; id: string; holdMs?: number }
  | { kind: 'prop'; prop: string; action: ScriptPropAction; hand?: 'left' | 'right' | 'both'; slot?: string; position?: { x: number; z: number } }
  | { kind: 'move'; to: { slot: string } | { near: string } | { x: number; z: number }; facing?: 'camera' | { angle: number }; durationMs?: number }
  | { kind: 'camera'; preset: CameraPreset; target?: string; durationMs?: number }
  | { kind: 'lighting'; preset: StageLightingPreset }
  | { kind: 'scene'; sceneId: string } | { kind: 'scene'; beats: Beat[] }
  | { kind: 'sequence'; items: { atMs: number; directive: PetPerformanceDirective }[]; totalMs?: number; interrupt?: SequenceInterruptPolicy };
```

- 全部 `.strict()`；`atMs` 严格递增，`atMs ≤ 30_000`，`items.length ≤ 8`。
- `prop.position` 复用 `stagePositionSchema`（±5m），`action` 复用 `SCRIPT_PROP_ACTIONS`。
- `scene.beats` 复用 `beatsSchema`（含升序校验）。

### 3.2 请求 / 回执

```ts
{ requestId: string(1..64), command: PetPerformanceCommand }

{
  requestId, status: 'completed' | 'rejected' | 'aborted', ok: boolean,
  startedAt: number, finishedAt: number,
  reason?: PetPerformanceRejection, detail?: string,
}
```

- `completed` ⇒ `ok === true` 且无 `reason`；`rejected/aborted` ⇒ `ok === false` 且必须带 `reason`；`finishedAt ≥ startedAt`。
- 拒绝原因：`unknown_capability / busy / quiet / sleeping / dnd / budget_exceeded / channel_offline / unsupported_avatar`。

### 3.3 能力清单（`capabilities.ts`）

```ts
{
  version: 1,
  digest: string(8),
  motions: { id, durationMs, loop, source: 'builtin' | 'pack' }[],
  poses: string[],
  expressions: ExpressionTag[],
  props: { id, kind: 'hand' | 'stage', license?, hand?, restY?, topY?, placeOffset?, use? }[],
  scenes: { id, durationMs, props: string[] }[],
  stage: { camera: CameraPreset[], lighting: StageLightingPreset[], slots: string[], defaultMoveDurationMs: number },
  say: { maxChars, maxDurationMs, expressions: ExpressionTag[] },
  limits: { maxSequenceMs, maxSequenceItems, maxCallsPerTurn },
}
```

- 清单内各列表 id 唯一；`scenes[].props` 必须出现在 `props[].id`（构建时 `superRefine`）。
- `buildPetCapabilityManifest(sources)` 负责归一化、算 digest、跑 schema；注册表漂移（重复 id、场景引用不存在道具）在构建即抛错。

## 4. 文件与改动

### 新增

| 文件 | 内容 |
|---|---|
| `packages/shared/src/schemas/pet/performance/` | `constants.ts`（拒绝原因/上限/状态）、`directives.ts`（10 类指令）、`receipt.ts`（请求/回执）、`budget.ts`（`estimatePerformanceActionMs` / `sequenceDirectiveDurationMs` / `checkPerformanceBudget`） |
| `packages/shared/src/schemas/pet/capabilities/` | `schema.ts`（清单形状）、`build.ts`（`buildPetCapabilityManifest` + digest）、`missing.ts`（`findMissingCapabilities`） |
| `packages/shared/src/schemas/pet/performance.test.ts` | 指令/回执/预算单测 |
| `packages/shared/src/schemas/pet/capabilities.test.ts` | 清单构建、digest 稳定、重复 id/未知道具抛错、缺能力检测 |
| `apps/web/src/features/avatar/registry/index.ts` | 只读注册表入口（`PROPS` + `BUILT_IN_SCENES`），不拉起渲染层 |
| `apps/web/src/features/pet/capabilities/manifest.ts` | `getPetCapabilityManifest()`：`MOTIONS/POSES` + `PROPS` + `BUILT_IN_SCENES` + 机位/灯光/站位 → 清单（缓存） |
| `apps/web/src/features/pet/capabilities/manifest.test.ts` | 清单与运行时注册表逐项一致 + 场戏道具可解析 |

### 修改

| 文件 | 改动 |
|---|---|
| `packages/shared/src/schemas/pet/index.ts` | 追加 performance / capabilities 的 re-export |
| `packages/shared/src/schemas/index.ts` | 追加上述两个模块导出 |
| `scripts/.structure-baseline.json` | 登记 `apps/web/src/features/avatar/vrm` 存量 14（v6.2 遗留，v6.4 回落） |

## 5. 验证

```powershell
pnpm --filter @wbfm/shared test
pnpm --filter @wbfm/web exec vitest run src/features/pet/capabilities
pnpm typecheck
pnpm check:lines
```

通过标准：

- shared 单测全绿，覆盖「合法 3 步 sequence」「非法 atMs/超 8 步/超 30s/超长台词/未知字段」「回执状态与 reason 一致性」「预算超限」。
- web 单测证明清单 motions/poses/props/scenes/camera/lighting/slots 与真实注册表**集合相等**，digest 稳定。
- `pnpm typecheck` 无错；`check:lines` 无新增超限文件。

## 6. 明确不做

- 不新增 `pet:directive` IPC、不改 `pet-manager`、不改 `relayPerformance`（M1）。
- 不扩展 `PET_MCP_TOOL_NAMES`、不加 `GET /api/pet/capabilities`（M3）。
- 不改桌宠字幕优先级与私聊会话（P0-4 / M4）。
- 不修 v6.2 遗留的三个运行时缺陷（舞台剧本不清理道具、`VrmPropLayer.hide` 不清 `requested`、stance/seating 关腿复位），单独排期。
