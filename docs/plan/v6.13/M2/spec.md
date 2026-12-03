# v6.13 M2 实施规格：写者收口与 fail-closed

> 任务清单沿用 [tasks.md](../tasks.md) 的 T2.1–T2.8；本文只定「怎么改」。M0 契约、M1 注册表已落地，本阶段才切唯一写者。
> 前置约束：单文件 ≤300 行、目录直接文件 ≤12（`stage/props` 已 14，禁止新增直接文件）、跨域只走目标目录 `index.ts`。

## 1. 目标与范围

- 舞台剧本的 `scene / prop / scale / body` 四类写入只由演出会话发起（T2.1）；presence 行为切换同理（T2.2）。
- 清理三态（收场 / 重播 / 打断）收敛到一个纯编排函数（T2.3）。
- legacy 直写开关保留一个版本、标 `@deprecated`，门禁禁止新增引用（T2.4）。
- 未知 prop / scene / guest 一律进降级清单（T2.5），客串模型加载失败记 `degraded(guest)` 且台词照念（T2.6），内容包加载失败可见（T2.7），生成输出复用 M1 统一校验器（T2.8）。
- 不在本阶段：`camera` / `audio` 写路径仍直写，仅继续上报意图（所有权矩阵 M2 行标注「顺延 M3」）；面板 UI 归 M4。

## 2. 关键决策

| # | 决策 | 理由 |
|---|---|---|
| D1 | 会话单例新增 `bind(writers)`：写入者登记成栈，`submit()` 裁决通过后**由会话调用** writer | 「唯一写入口」落在会话层，业务层只提交意图 |
| D2 | writer 载荷用 `intent.payload`，不新增平行结构 | 复用 M0 契约，避免第二套消息 |
| D3 | legacy 开关是**代码常量** `LEGACY_DIRECT_WRITE = false`，不读环境变量 | 避免 `check:env-flags` 新增登记；一个版本后整文件删除 |
| D4 | 清理编排抽成 `runSessionCleanup(trigger, targets)` 纯函数 | 三态可单测，不依赖 React 渲染 |
| D5 | 降级入口统一为 `SessionEntry`；舞台 `degradedCues` 由 `cueToIntents` 的 `degraded` 转换而来 | 一处判定，面板与降级条同源 |
| D6 | 客串模型加载失败：保留席位映射（台词可派发），仅隐藏渲染并记 `cast` 通道降级 | 「画外音」要求 actor 仍可解析 |
| D7 | 生成期校验在 `parseGeneratedScene` 里追加 `validatePerformanceRefs`，有任何 problem 即整条拒绝 | 与 M1 同一实现，不做静默替换 |

## 3. 文件级改动

### 3.1 会话层（新增）

**`apps/web/src/features/stage/session/session-writers.ts`**（新增，约 45 行）

```ts
export type SessionWriters = {
  body?: (intent: SessionIntent) => void;
  scene?: (intent: SessionIntent) => void;
  prop?: (intent: SessionIntent) => void;
  scale?: (intent: SessionIntent) => void;
  /** 收场/重播/打断的统一清理入口 */
  cleanup?: (trigger: 'exit' | 'replay' | 'interrupt') => void;
};
```
- 模块内维护 `stack: SessionWriters[]`；`bind(writers)` 入栈并返回 `unbind`（幂等，按对象身份出栈）。
- `activeWriters()` 取栈顶；`dispatch(intent)`：按 `intent.channel` 找 writer，存在则调用。

**`apps/web/src/features/stage/session/performance-session.ts`**（改，保持 ≈70 行）
- `submit(intent)`：`applySessionIntent` 后，若 `decision.accepted` 且非 legacy，调用 `dispatch(intent)`；返回 decision 不变。
- `submitBehavior(owner, behaviorId)`：改为经 `submit` 走 `body` 通道（payload 仍是 behaviorId），presence 侧不再直写控制器。
- `bind(writers)` / `unbind` 透出；`end(trigger = 'exit')` 先调 `activeWriters()?.cleanup?.(trigger)` 再重建状态；`reset()` 走 `cleanup('interrupt')`。
- 新增 `sessionProblemEntries()`：把 `entries.filter(kind==='degraded')` 映射为 `{ kind, id }` 供舞台降级条复用。

**`apps/web/src/features/stage/session/legacy-write.ts`**（新增，约 10 行）

```ts
/**
 * @deprecated v6.13 M2 过渡开关：仅保留一个版本，v6.14 删除（连同本文件与两处分支）。
 * 设为 true 时剧本/presence 直接写控制器，会话只观测（= v6.12 行为，用于回滚比对）。
 */
export const LEGACY_DIRECT_WRITE = false;
```

**`apps/web/src/features/stage/session/session-cleanup.ts`**（新增，约 40 行）
- `runSessionCleanup(trigger, targets)`：
  - `exit`：`props.clear()` → `scenes.clear()` → `scales.end()` → `guests.end()` → `body.clear?.()`
  - `replay`：`props.clear()` → `scenes.clear()` → `scales.clear()` → `guests.reset()` → `body.clear?.()`
  - `interrupt`：同 `replay`，但 `guests.reset()` 在 `props.clear()` 之前（先收客串再收道具）
- 目标接口 `{ props: {clear}, scenes: {clear}, scales: {end,clear}, guests: {end,reset}, body?: {clear} }`。

**`apps/web/src/features/stage/session/index.ts`**：追加导出 `SessionWriters`、`LEGACY_DIRECT_WRITE`、`runSessionCleanup`、`sessionProblemEntries`（仅类型与新函数，不加直接文件到别处）。

### 3.2 舞台剧本（T2.1 / T2.3 / T2.5）

**`apps/web/src/features/stage/session/script-intents.ts`**
- prop 分支：`PROPS[cue.prop]` 未登记 → `degraded: { reason: 'prop:<id>' }`；场景类/手持类动作与 `kind` 不匹配也降级（`prop-mismatch:<id>/<action>`）。
- scene 分支：现有 `scenePlacements` 判定保留；`actor` 未知时降级 `actor:<id>`。
- 新增 `cueToIntents` 的 `cast` 分支：cue 为 `speak`/`line` 且 `actor` 是 `guest:*` 但未解析出槽位 → `degraded: { reason: 'guest:<id>' }`（供 T2.6 与生成期共用）。

**`apps/web/src/features/stage/session/use-performance-session.ts`**
- 新签名：`usePerformanceSession(sceneId, writers?: SessionWriters)`；`React.useEffect` 内 `bind` / `unbind`。
- 保留 `{ submitCue, end }`，`end()` 调 `performanceSession.end('exit')`。
- 新增 `restart()` 调 `performanceSession.end('replay')`，供舞台重播复用。

**`apps/web/src/features/stage/script/cues/use-stage-session-writers.ts`**（新增，约 55 行）
- 入参：`{ applyMotion, applyProp, applyScene, applyScale, clearBody, targets }`。
- 返回 `SessionWriters`，四个 writer 读 `intent.payload`：
  - `body`：`payload = { slot, cue: StageMotionCue }` → `applyMotion(slot, cue)`
  - `scene`：`payload = { slot, scene: string | null }` → `applyScene(slot, scene)`
  - `prop`：`payload = { cue: PropCue, cast, label }` → `applyProp(cue, cast, label)`（`setPropLabel` 移到 writer 内）
  - `scale`：`payload = { slot, to, options }` → `applyScale(slot, to, options)`
  - `cleanup`：`runSessionCleanup(trigger, targets)`

**`apps/web/src/features/stage/script/use-stage-script.ts`**（改，必须净减行数，当前 300 行）
- 删除 `sink` 内对 `sceneCues.show/hide`、`scaleCues.apply`、`setMotionCues/setMotionKeys`、`applyPropCue/setPropLabel` 的直接调用，改为 `session.submit(intent)`（意图由 `cueToIntents` 产出）。
- `sink.end()` 缩为 `setEnded(true); sceneEnded = true; session.end();`（清理交给 `cleanup`）。
- 换场 effect 的清理改为 `session.restart()` + 保留 `setPositions/setDegradedCues` 等本地状态重置（净减）。
- 降级条：新增 effect，把 `performanceSession.snapshot().entries` 里 `degraded` 映射到 `degradedCues`（`mergeDegradedCue`），去重由会话负责。
- `guests` 绑定：`useStageGuests` 的 `applyScale` 仍直连 `scaleCues.apply`（客串隐显不属于四个治理写者），但在 `use-stage-guests` 之上不做改动。

**`apps/web/src/features/stage/script/script-motion.ts`**
- `DegradedCueKind` 扩为 `'motion' | 'behavior' | 'pose' | 'scene' | 'actor' | 'prop' | 'guest'`。

### 3.3 presence（T2.2）

**`apps/web/src/features/pet/stage/presence/use-pet-stage-runtime.ts`**
- `playBehavior`：`LEGACY_DIRECT_WRITE` 为 true 时保持现状（直写 + 上报）；否则只 `performanceSession.submitBehavior('presence', id)`。
- 新增 `React.useEffect(() => performanceSession.bind({ body: (intent) => controllerRef...playBehavior(intent.payload as string) }), [])`，卸载时 `unbind`；控制器缺失时记 `degraded`（`presence:no-controller`）。

### 3.4 客串加载失败（T2.6）

**`apps/web/src/features/stage/theater/use-theater-readiness.ts`**
- 增加 `failed: Partial<Record<StageSlot, true>>` 与 `markFailed(slot)`；失败同时计入 `done`（幕布不卡住），`failedSlots` 随返回值暴露。

**`apps/web/src/features/stage/stage-actor.tsx`**（模型 error 回调处）
- 调用 `markReady(slot)` 的同路径补 `markFailed?.(slot)`（由 `StageScriptPlayer` 透传，缺省不报错）。

**`apps/web/src/features/stage/script/use-stage-script.ts`**
- 新增 effect：`readiness.failedSlots` 中属于 `cast.guests` 的槽位 → `performanceSession.submit({ owner:'script', channel:'cast', key:'cast', at, degraded:{ reason:`guest:model:<id>` } })` 并 `mergeDegradedCue(prev,'guest',id)`；同时把该槽位加入 `hiddenGuestSlots`。
- `hiddenGuestSlots` 通过 `StageScriptPlayer` 新增字段 `hiddenGuests?: readonly StageSlot[]` 传下去，`stage-script-layer.tsx` 渲染客串演员时命中即不渲染模型（台词/聚焦仍按槽位执行）。

### 3.5 内容包失败可见（T2.7）

**`apps/web/src/features/avatar/vrm/props/use-prop-content.ts`**
- `catch` 分支改为 `setProblems(['content:unavailable'])`（不再静默）；`registerSceneSets/registerGuestCards` 失败时把 rejected id 追加进 `problems`。
- 现有 `problems` 已由 hook 返回，本阶段只在 `apps/web/src/features/pet/stage/debug/use-pet-prop-debug.ts` 增加一个 `contentProblems` 字段透出（不发新面板）。

### 3.6 生成期校验（T2.8）

**`apps/web/src/features/avatar/script/validation/ref-catalog.ts`**（新增，约 40 行）
- `performanceRefCatalog(registry: PropRegistry = PROPS): PerformanceRefCatalog`：
  `props`（id→kind）、`sceneSets`（`SCENE_SETS` + `sceneSetIds()`）、`guests`（`guestCardIds()`）、`models`（`BUILTIN_VRM_MODELS.map(m=>m.modelId)` + `Object.keys(AVATAR_MODELS)`）、`actors`（`THEATER_CAST.map(m=>m.refId)`）。

**`apps/web/src/features/avatar/vrm/props/scene/scene-sets.ts`**
- 导出 `sceneSetIds(): string[]`（内置 + 运行时内容包）。

**`apps/web/src/features/avatar/script/generation/llm/parse.ts`**
- `parseGeneratedScene` 在 `validateScene` 之后追加：

```ts
const refs = validatePerformanceRefs({ scenes: [validated.scene] }, performanceRefCatalog());
if (refs.length > 0) return { scene: null, story: null, issues: refs.map((p) => `${p.id}: ${p.reason}`) };
```
- `apps/web/src/lib/server/server-scheduler.ts` 等其它调用方不变（校验在解析函数内完成）。

### 3.7 门禁（T2.4）

**`scripts/check-patterns.mjs`**
- 新增规则 `P9-legacy-stage-write`：`roots: ['apps/web/src']`，`file: /\.(ts|tsx)$/`，`skip: /\.test\.(ts|tsx)$/`，`scan` 匹配 `LEGACY_DIRECT_WRITE`。
- 规则提示：`legacy 直写只允许保留一个版本，禁止新增引用；v6.14 连同 legacy-write.ts 一起删`。
- 落地时跑 `pnpm audit:patterns --write-baseline` 把当前 3 处（定义 + 两处分支）写进基线，之后新增即失败。

## 4. 测试

| 文件 | 断言 |
|---|---|
| `apps/web/src/features/stage/session/session-writers.test.ts`（新） | `bind` 栈顶生效、`unbind` 回落、被拒意图不调用 writer、`cleanup` 收到正确 trigger |
| `apps/web/src/features/stage/session/session-cleanup.test.ts`（新） | 三态（exit/replay/interrupt）各自调用顺序与次数，用 spy 目标对象 |
| `apps/web/src/features/stage/session/session.test.ts`（改） | 新增：未登记 prop/scene/guest 意图产出 `degraded` 且 `sessionProblemEntries()` 可读；presence 行为经 body writer 落到控制器替身 |
| `apps/web/src/features/stage/script/__tests__/script-intents.test.ts`（新） | `cueToIntents` 的 prop 未知/类型不匹配、guest speak 未解析均带 `degraded.reason` |
| `apps/web/src/features/avatar/script/validation/registry.test.ts`（改） | `performanceRefCatalog` 覆盖内置 props/sceneSets/actors/models |
| `apps/web/src/features/avatar/script/generation/llm/parse.test.ts`（改/新） | 未登记 actor / 未声明 guest / 未登记 prop 各一条：`scene === null` 且 `issues` 含原因 |
| `apps/web/src/features/stage/theater/__tests__/use-theater-readiness.test.ts`（新） | `markFailed` 同时计入就绪，`failedSlots` 暴露 |

## 5. 验证步骤

1. `pnpm typecheck && pnpm lint && pnpm check:lines && pnpm check:structure && pnpm check:cycles`
2. 定向测试：`pnpm --filter @wbfm/web exec vitest run src/features/stage/session src/features/stage/script src/features/stage/theater src/features/avatar/script/validation src/features/avatar/script/generation`
3. `pnpm audit:patterns`（应只接受基线内的 3 处 legacy 引用）
4. 全量：`pnpm test`（已知偶发：`@wbfm/core` trigger-service HMAC 用例单跑可通过，与本改动无关）
5. `pnpm sync-version:check`
6. 人工核对：`use-stage-script.ts` ≤300 行；`stage/props` 无新增直接文件。

## 6. 风险与回滚

| 风险 | 对策 |
|---|---|
| 写路径切换后行为回归（motion 覆盖时序） | `LEGACY_DIRECT_WRITE = true` 一键回滚到 v6.12 直写；M2 提交内保留对照分支 |
| `use-stage-script.ts` 超 300 行 | writer 注册外迁到 `cues/use-stage-session-writers.ts`；清理外迁到 `session-cleanup.ts`；实施后立即跑 `check:lines` |
| 生成期拒绝率上升 | 只在 `parseGeneratedScene` 追加统一校验，提示词派生留 M3；先用解析单测锁定 3 类拒绝 |
| 客串失败隐藏后残留缩放 | `runSessionCleanup('replay')` 调 `guests.reset()`，失败槽位随 `scales.clear()` 回 1 |

## 7. 提交

- 单 commit：`feat(v6.13): M2 写者收口与 fail-closed`，落到 `plan/v6.13` 分支（不推送、不打 tag）。
- 同步更新 `docs/plan/v6.13/tasks.md` 勾选 T2.1–T2.8，`ownership.md` 第 2 节「M2 唯一写者」列改为已切换，camera/audio 标注顺延 M3，并写明 v6.14 删除 legacy。
