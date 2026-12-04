# v6.13 舞台写入所有权矩阵

> v6.14 定稿：全仓单一写入口（legacy 开关与 P9 规则已删除），camera/audio 也由会话写入。
> 对应任务 T0.2（契约）与 T2.1/T2.2（切换）。目的：先定义「哪块舞台归谁写」，M0 只记录与裁决，M2 起会话是唯一写入口。
> 契约实现：`packages/shared/src/schemas/script/performance/session.ts`；窗口级单例：`apps/web/src/features/stage/session/performance-session.ts`；写入者栈：同目录 `session-writers.ts`。

## 1. 原则

1. **通道独占**：同一个通道/资源键，同一时刻只有一个 owner。
2. **写者已收口（M2，v6.14 M0 清零）**：`submit()` 裁决通过后由会话回调 writer 执行；剧本/presence 不再直接写控制器。legacy 直写开关与 `P9` 门禁规则已在 v6.14 M0 删除，全仓只剩一条写路径。
3. **冲突不静默**：抢不到的一方不执行、不重试、不回落，写一条 `conflict` 或 `degraded` 条目；演出不中断。
4. **同 owner 可覆盖**：同一 owner 对同一区域/资源键的后续意图视为更新，不记冲突。

## 2. 通道与所有者

| 通道 | 资源键 | v6.12 实际写者 | M0 意图来源 | M2 唯一写者 | 冲突判定 |
|---|---|---|---|---|---|
| `body` | `body:<region>`（region 如 `upperBody`） | 剧本 motion/behavior/pose、presence 行为、帧台账 | `cueToIntents`（script）、`submitBehavior`（presence） | 会话（body writer） | 优先级高者接管；同优先级比 `at`（更早赢）；同优先级更晚者记 conflict |
| `scene` | `scene:<slot>` | 舞台 `useStageSceneCues`、v6.9.2 行为绑定 | `cue.kind==='scene'` | 会话（scene writer） | 同键第二个 owner 一律 conflict |
| `prop` | `prop:<slot>`（手持）/ `prop:<instance>`（共享道具） | `useScriptProps` + prop-manifest 计划 | `cue.kind==='prop'` | 会话（prop writer） | 同上 |
| `scale` | `scale:<slot>` | 舞台布局缩放、桌宠 VrmSquash | `cue.kind==='scale'` | 会话（scale writer） | 同上 |
| `camera` | `camera` | 舞台导演台 / 剧本 camera cue | `cue.kind==='camera'` | 会话（camera writer） | 同上 |
| `audio` | `audio` | `useScriptBgm` | `cue.kind==='sound'` | 会话（audio writer） | 同上 |
| `cast` | `cast` | 场景 cast/guests 装载 | 客串加载失败降级（M2） | 会话（暂只记降级，不接管装载） | 同上 |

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

## 5. 落地边界

- M0 只记录与裁决；M2 起剧本/presence 通过会话写入，`camera`/`audio` 也在 M2 一并收口。
- 客串模型装载仍由 `buildScriptCast` + 预载负责；加载失败只记 `degraded(guest)` 并隐藏渲染，台词按槽位照念（画外音）。
- 客串入场/退场的渐显渐隐属于客串生命周期，直接走布局缩放的 `applyScale`（不提交 `scale` intent），避免与剧本 scale cue 抢同一资源键。
- legacy 直写开关 `LEGACY_DIRECT_WRITE` 与 `P9-legacy-stage-write` 规则已于 v6.14 M0 删除（`legacy-write.ts` 一并移除），不再保留第二条写路径。
- 清理统一走 `runSessionCleanup(trigger, targets)`：`exit` 收势回落、`replay` 立即复位、`interrupt` 先收客串再收道具。
