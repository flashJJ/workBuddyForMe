# v6.3 M2 道具与舞台 Spec

> 对应 `docs/plan/v6.3/README.md` §6 M2
> 前置：M1 通道已打通（`pet:directive`），M0 契约已冻结

## 1. 目标

在 M1 的请求-响应通道上补齐 4 类舞台指令与 1 类编排指令：

1. `prop`：拿 / 放 / 收 / 用 / 举；`place` 支持落到承托件台面。
2. `move`：按槽位 / 米制坐标走位，`facing` 控制朝向。
3. `camera`：切换机位 preset（桌宠单窗）。
4. `lighting`：切换灯光 preset。
5. `sequence`：按 `atMs` 时间轴编排上述单步指令，完成后才回执 `completed`；中途被安静/睡眠/勿扰打断回执 `aborted`。

验收片段（真机）：**走位 → 拿杯 → 放桌 → 台词** 一条 sequence 完整执行，回执 `completed`。

## 2. 关键决策

| 决策点 | 结论 |
|---|---|
| 适用形象 | 仅 VRM。Live2D 的 prop/move/camera/lighting 逐条回 `unsupported_avatar`；sequence 内仅 say/expression 可执行，遇到舞台动作即整段失败 |
| prop 通道 | 复用 `VrmController`：`attachProp`（手持）、`showProp`（场景件）、`useProp`（道具动画）、`syncStageProps`（落点计划） |
| place 落点 | 复用 `PROPS` / `PROP_PAIRS` 口径：显式 `position`/`slot` 优先；否则落到默认承托件（如 `teacup` → `table`）台面 `topY + restY`，水平加 `placeOffset`；无承托件则落在角色当前站位 + 偏移 |
| place 顺序 | 先 `attachProp(id, false)` 放开手，再提交新的共享计划（`VrmPropLayer.syncStage` 不抢正被手拿着的同 id） |
| 共享计划维护 | 桌宠渲染层在 hook 内维护累积计划（`useRef`）；`show`/`hide`/`place`/`attach` 每次变更后整体 `syncStageProps(plan)`，保证幂等 |
| `give` | 单角色无接收方 → 按 `attach`（举出）处理，detail 不报错 |
| `hand` 字段 | 桌面端不支持按指令改手（以 manifest 的 `hand` 为准），显式值忽略 |
| move 目标 | `slot` → 桌宠单窗压缩槽位 `PET_SLOT_POINTS`（±0.32 / farRight 0.4；舞台 ±1.2 会走出约 1m 宽的可视画框）；`near` → 保持当前站位；`{x,z}` 先按 `STAGE_WALKABLE` 校验，越界拒绝 `unsupported_avatar`，合法值再夹到单窗框 ±0.5/±0.25 |
| move 执行 | `controller.moveStageTo(point, { durationMs })`；`facing` 即刻调用 `setStageFacing`（camera = 0，angle 原样） |
| camera | pet-stage 新增 rig 状态，经 `AvatarCanvasRouter → VrmCanvas` 下发 `cameraRigFor(preset)`；切换即时生效（复用 refit），`durationMs` 只参与预算/时间轴估算。取景时按角色当前走位加 `offsetX`，特写不会把走位后的角色裁到画外；不做持续跟随 |
| camera 跟位 | `fitVrmToCamera` 新增 `offsetX`（米）：`refit` 时读 `controller.stageMove.x`，相机与注视点同步平移；机位切换后再走位会偏出画面，由下一次机位指令重新取景 |
| camera target | 单角色窗忽略 `target`（不报错） |
| lighting | 新增 rig 状态，经 `lightingRigFor(preset)` 下发；即时生效 |
| 状态保持 | camera/lighting 切到新 preset 后保持，直到下一次指令修改；不回滚默认值 |
| 单步完成语义 | 触发成功即 `completed`（与 M1 一致，含 move/prop） |
| sequence 完成语义 | 到最后一步的估算结束时刻（显式 `totalMs` 与「末步 atMs + 估算时长」取大）才 `completed`；任一步失败立即以其原因结束并清理定时器 |
| sequence 打断 | 运行中 quiet/sleeping/dnd 变为 true → `aborted` + 对应 reason；`interrupt=none` 仅跳过「非门控」打断（M2 暂无其他打断源），门控仍生效 |
| 预算 | hook 执行前调 `checkPerformanceBudget`，超 30s 回 `budget_exceeded`；M0 的 8 项拒绝原因不扩枚举 |
| 超时 | 主进程按命令估算：`sequenceDirectiveDurationMs` / `estimatePerformanceActionMs` + 5s 余量；scene 仍用 20s 基线 |
| 回执状态 | 打断回 `aborted`，其余失败回 `rejected`（M1 仅 rejected，M2 扩展） |

## 3. 执行语义（桌宠渲染层）

| 指令 | 行为 | 失败条件 |
|---|---|---|
| `prop attach/hold/give` | 手持件 `attachProp(id, true)`；同时从共享计划移除同 id | 控制器无道具能力 / 加载失败 → `unsupported_avatar` |
| `prop detach/put-away` | `attachProp(id, false)` | 同上 |
| `prop show` | stage 件 → 加入共享计划（manifest 坐标）；hand 件 → 按 attach | 同上 |
| `prop hide` | 从共享计划移除（含以其为承托的件），并 `showProp(id, false)` / `attachProp(id, false)` | 同上 |
| `prop use` | 未挂载先 attach，再 `useProp(id)` | 道具无动画 / 加载失败 → `unsupported_avatar` |
| `prop place` | 先 detach 手中件，再 upsert 落点（含自动承托件）并同步计划 | 未知槽位 → `unknown_capability`；无道具能力 → `unsupported_avatar` |
| `move` | `moveStageTo` + `setStageFacing` | 无控制器方法 / 目标越界 → `unsupported_avatar`；未知槽位 → `unknown_capability` |
| `camera` | `setCameraPreset(preset)` | 非 VRM / 未接 rig → `unsupported_avatar` |
| `lighting` | `setLightingPreset(preset)` | 同上 |
| `sequence` | 按 `atMs` 定时执行单步；全部结束回 completed | 单步失败透传；门控打断 → `aborted` |

## 4. 文件与改动

### 新增

| 文件 | 内容 |
|---|---|
| `apps/web/src/features/pet/stage/directive/prop-plan.ts` | 纯函数：prop 动作 → 手持动作 + 共享落点计划（`PROPS`/`PROP_PAIRS` 口径），含承托件 upsert/removeTree |
| `apps/web/src/features/pet/stage/directive/prop-plan.test.ts` | attach/place 落台面/hide 连带收承托件/未知槽位 |
| `apps/web/src/features/pet/stage/directive/sequence.ts` | 时间轴调度器：`atMs` 定时、失败短路、`abort(reason)`、完成时刻取大；注入 timers 可测 |
| `apps/web/src/features/pet/stage/directive/sequence.test.ts` | 顺序执行/失败短路/abort/完成时刻/totalMs |
| `apps/web/src/features/pet/stage/directive/use-pet-stage-rigs.ts` | 桌宠窗 camera/lighting rig 状态（preset → rig），供 pet-stage 传给画布与指令 hook |
| `apps/web/src/features/pet/stage/directive/use-pet-stage-rigs.test.ts` | optional（随 hook 一起覆盖） |

### 修改

| 文件 | 改动 |
|---|---|
| `packages/shared/src/pet/directive.ts` | 新增 `PET_DIRECTIVE_TIMEOUT_MARGIN_MS = 5_000`、`directiveTimeoutMs(command)`（sequence 用总时长、单步用估算、scene 用基线） |
| `apps/web/src/features/pet/stage/directive/execute.ts` | 扩展控制器接口（prop/move）；`executePetDirective` 改 async；新增 prop/move/camera/lighting 分支；camera/lighting 走 env 的 stage 桥 |
| `apps/web/src/features/pet/stage/directive/use-pet-directive.ts` | 预算检查、槽位校验、sequence 编排与门控打断、aborted 回执、stage 桥注入（rigs + 共享计划 ref） |
| `apps/web/src/features/pet/pet-stage.tsx` | 引入 `usePetStageRigs`，`cameraRig`/`lightingRig` 传给 `AvatarCanvasRouter`，rigs 传给 `usePetDirective` |
| `apps/desktop/src/main/pet/directive/pet-directive.ts` | 超时改为 `directiveTimeoutMs(command)`（测试注入仍可覆盖） |
| `apps/web/src/features/pet/stage/directive/execute.test.ts` | 适配 async；补 prop/move/camera/lighting 成功与失败 |
| `apps/web/src/features/pet/stage/directive/use-pet-directive.test.ts` | 补 sequence completed/aborted、budget、未知槽位 |
| `apps/desktop/src/main/pet/directive/pet-directive.test.ts` | 补「sequence 超时按总时长估算」 |

## 5. 验证

```powershell
pnpm --filter @wbfm/shared test
pnpm --filter @wbfm/desktop test:unit
pnpm --filter @wbfm/web exec vitest run src/features/pet/stage/directive
pnpm typecheck
pnpm check:lines
pnpm check:structure
```

真机（主窗控制台）：

```js
await window.wbfm.pet.perform({
  requestId: 'm2-skit',
  command: {
    kind: 'sequence',
    items: [
      { atMs: 0, directive: { kind: 'move', to: { slot: 'right' }, facing: 'camera' } },
      { atMs: 1500, directive: { kind: 'prop', prop: 'teacup', action: 'attach' } },
      { atMs: 3000, directive: { kind: 'prop', prop: 'teacup', action: 'place' } },
      { atMs: 3800, directive: { kind: 'say', text: '杯子放好啦' } },
    ],
    totalMs: 6000,
  },
})
await window.wbfm.pet.perform({ requestId: 'm2-camera', command: { kind: 'camera', preset: 'close' } })
await window.wbfm.pet.perform({ requestId: 'm2-light', command: { kind: 'lighting', preset: 'warm' } })
```

期望：skit 约 6s 后 `completed`，桌宠走位、拿杯、杯子落在桌上、气泡台词；camera/lighting 即时切换并保持。

## 6. 不做

- 不接 `scene`（仍 `unsupported_avatar`，M3 工具面/场戏）。
- 不做镜头缓动与灯光渐变（M2 即时切换；视觉打磨留 M4）。
- 不做 Live2D 舞台能力。
- 不做工具面与 MCP 扩展（M3）。
