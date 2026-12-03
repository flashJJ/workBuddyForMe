# v6.13 M0 舞台写入所有权矩阵

> 对应任务 T0.2。目的：先定义「哪块舞台归谁写」，M0 只记录与裁决，M2 才真正切换唯一写者。
> 契约实现：`packages/shared/src/schemas/script/performance/session.ts`；窗口级单例：`apps/web/src/features/stage/session/performance-session.ts`。

## 1. 原则

1. **通道独占**：同一个通道/资源键，同一时刻只有一个 owner。
2. **写者不变**：M0 阶段所有旧直写路径（`playBehavior` / `syncStageScene` / `attachProp` / `setScale` / 镜头 / BGM）原样保留；会话只收意图、出裁决、导快照。
3. **冲突不静默**：抢不到的一方不执行、不重试、不回落，写一条 `conflict` 或 `degraded` 条目；演出不中断。
4. **同 owner 可覆盖**：同一 owner 对同一区域/资源键的后续意图视为更新，不记冲突。

## 2. 通道与所有者

| 通道 | 资源键 | v6.12 实际写者 | M0 意图来源 | M2 唯一写者 | 冲突判定 |
|---|---|---|---|---|---|
| `body` | `body:<region>`（region 如 `upperBody`） | 剧本 motion/behavior/pose、presence 行为、帧台账 | `cueToIntents`（script）、`submitBehavior`（presence） | 会话 | 优先级高者接管；同优先级比 `at`（更早赢）；同优先级更晚者记 conflict |
| `scene` | `scene:<slot>` | 舞台 `useStageSceneCues`、v6.9.2 行为绑定 | `cue.kind==='scene'` | 会话 | 同键第二个 owner 一律 conflict |
| `prop` | `prop:<slot>`（手持）/ `prop:<instance>`（共享道具） | `useScriptProps` + prop-manifest 计划 | `cue.kind==='prop'` | 会话 | 同上 |
| `scale` | `scale:<slot>` | 舞台布局缩放、桌宠 VrmSquash | `cue.kind==='scale'` | 会话 | 同上 |
| `camera` | `camera` | 舞台导演台 / 剧本 camera cue | `cue.kind==='camera'` | 会话 | 同上 |
| `audio` | `audio` | `useScriptBgm` | `cue.kind==='sound'` | 会话 | 同上 |
| `cast` | `cast` | 场景 cast/guests 装载 | 本阶段未接入（留给 M1/M2 客串生命周期） | 会话 | 同上 |

`line` / `speak` / `expression` 属文本与表情通道，v6.13 不纳入会话治理，仍由执行端直写。

## 3. 骨相通道仲裁

- 优先级常量：`SESSION_PRIORITY`（shared）与 web 的 `FRAME_PRIORITY` **数值必须一致**，由 `apps/web/src/features/stage/session/session.test.ts` 的对齐用例守护。
  - `base 0 / idle 5 / motion 10 / accent 12 / script 15 / seat 20 / prop 20 / overlay 30`
- M0 取用：剧本动作类 cue 记 `script`（15），presence 行为记 `motion`（10）；后续按需细分。
- 判定顺序：无占用 → 接受；同 owner → 更新；优先级更高 → 接管；同优先级且 `at` 更早 → 接管；否则 conflict。
- 区域粒度目前只到 `upperBody`，M2 接入既有 `BODY_REGIONS` 后可细化。

## 4. 条目与快照

冲突/降级条目统一形状（同 `kind|channel|owner|other|region|reason` 去重，保持出现顺序）：

```ts
{ kind: 'conflict' | 'degraded', channel, owner, other?, region?, at, reason }
```

- `degraded` 例：`actor:<id>`（未登记演员）、`scene:<id>`（未登记场景组）、`missing-key`、`missing-regions`；
- 快照 `performanceSession.snapshot()` 返回 `{ sceneId, applied, rejected, claims[], entries[] }`，M4 面板与 `__stageDebug.session` 共用；
- 收场 `end()` 清空归属与条目、保留 `sceneId`；钩子卸载 `reset()` 清空全部。

## 5. M0 边界

- 不切换写者、不改渲染、不改清理顺序；
- 不接管客串模型装载与显隐（`cast` 通道留到 M2）；
- 不引入 legacy 开关（M0 本来就没切）；写路径开关与删除计划见 M2 / v6.14。
