# v6.16 契约：导演轨道、多幕与编排评分

> 状态：✅ 随 v6.16.0 定稿（M0–M3）
> 用途：剧本作者与排障的最小参考；实现以代码与统一校验器为准。
> 返回：[方案](./README.md) ｜ [任务](./tasks.md) ｜ [发行说明](../../roadmap/v6.16.0-release-notes.md)

## 1. 导演轨道（M0）

### 1.1 结构

`Scene.director?: { tempo?, camera?, scale?, audio? }`，使用即要求 `schemaVersion: 2`：

```json
{
  "tempo": "normal",
  "camera": [
    { "at": 0, "preset": "wide" },
    { "at": 5000, "preset": "close", "target": "actor:xuetuan" }
  ],
  "scale": [{ "at": 12_000, "actor": "actor:xuetuan", "to": 1.2, "durationMs": 800 }],
  "audio": [{ "at": 2000, "sound": "bgm:theme-calm", "volume": 0.2 }]
}
```

| 字段 | 约束 |
|---|---|
| `tempo` | `calm / normal / lively`；calm 把镜头最短停留抬到 1600ms |
| `camera[].at` | 0–`BEAT_MAX_MS`，同轨升序；单场 ≤8 次 |
| `camera[].preset` | `CAMERA_PRESETS`（wide/medium/close/over-shoulder/follow） |
| `camera[].target` | `actor:<id>` 或 `prop:<id>`；`close` 必填；actor 必须在 cast |
| `scale[].to` | 0.6–1.8；`durationMs` 0–5000 |
| `scale[].actor` | 必须在 cast |
| `audio[].sound` | 已登记内置曲目（`SCRIPT_BGM_TRACKS`）；未知 id 运行时降级为无 BGM |
| `audio[].volume` | 0–1；`showType=dialogue/dance` 不开放 audio |

### 1.2 执行

- `validateDirectorPlan` 复用 `CameraPlan`：最短停留 800ms（calm 1600ms）、单场切换上限 8；
- `directorCues` 把轨道展开成既有 `camera / scale / sound` cue：执行端零改动，会话 camera/audio/scale 通道与 writer 原样生效；
- `flattenTimeline` 与 `compilePerformanceScore` 合并 beats + 导演轨道；同 `at` 时 beats 先执行；
- 生成侧：beats 仍禁用 `camera / sound / scale`（同一效果只写一处），导演轨道是唯一入口。

### 1.3 提示词目录（M3）

- `ScriptPrimitiveCatalog.director = { cameraPresets, tempos, bgmTracks, scale }`，由 shared 常量与 `SCRIPT_BGM_TRACKS` 派生；
- 新增镜头/曲目/调整推荐区间只改注册表或曲目表，提示词自动生效。

## 2. 多幕（M1）

### 2.1 结构

`Scene.acts?: { id, at, label?, scene?, guests? }[]`：

- 2–3 幕，首幕 `at=0`，同轨升序，`id` 唯一；
- `at` 不得晚于最后一条 beat；
- `scene` 必须是已登记场景组（`validatePerformanceRefs`）；
- `guests` 必须已在 `scene.guests` 声明，单幕 ≤2。

### 2.2 执行

进入新幕（幕时间先于同刻 cue）：

1. 会话 `end('act')`：清动作 / 道具 / 场景组 / 缩放（不清客串）；
2. `act.scene` 对全部常驻席位逐席 `scene show`（走会话意图，经仲裁与 writer）；
3. `guests.enterAct(act.guests ?? [])`：幕声明的客串在场，其余立即隐藏；幕内不再按全局 `entranceAt/exitAt` 重放；
4. `session.enterAct(act.id)`：只更新诊断槽位。

重播/打断仍走原清理路径（`replay` / `interrupt`），不依赖幕。

### 2.3 观测

- `sessionSnapshot(state, act)` 新增 `act`；
- 舞台「演出会话」面板显示「幕次」；
- `__stageDebug.session.act` 可断言；
- 生成多幕：提示词第 17 条；解析保留合法多幕，未登记场景组整条拒绝。

## 3. 编排评分（M2）

`scoreShowStaging(scene)` 输出 0–100：

| 项 | 规则 | 扣分 |
|---|---|---|
| 时长 | 60–180s | -20 |
| 台词 | ≥3 句 | 0 句 -40；1–2 句 -20 |
| 镜头 | 2–5 次 | 0 次 -10；1 次 -5；>5 次 -5 |
| 客串 | 声明了就必须有 cue | -15 |
| 降级率 | 演出谱 ignored / 总 cue | >20% -20；>0 -10 |

阈值 `STAGING_SCORE_LIMITS`：

- `< 55`：生成整条拒绝（`staging:*`）；
- `55–69` 且有多幕：`stripSceneActs` 降级单幕后入队；
- `≥ 70`：正常入队。

质量报告 `GenerationQualityReport.staging` 聚合：场景数、平均分、低分场景数、镜头切换总数、多幕场景数；设置 → 剧本「生成质量」面板展示。
