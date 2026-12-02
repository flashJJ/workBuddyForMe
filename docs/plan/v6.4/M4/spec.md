# v6.4 M4 场戏执行与字幕播放对齐 Spec

> 对应 `docs/plan/v6.4/README.md` §5 M4 与 [contracts.md](../contracts.md) §4
> 两件事：`pet_perform(sceneId)` 真正能演；桌宠气泡跟着音频播放走，而不是跟着合成帧走。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | 场戏查询：`{kind:'scene', sceneId}` 从能力清单解析；内联 `beats` 仍拒绝 | 单测 + 真机 |
| T2 | cue → 现有动作指令：line/speak/motion/pose/expression/prop/move/camera/sequence | 单测逐类 |
| T3 | 多席过滤：只执行当前 actor（`cast[0]` 或缺省）的 cue；其余记录 `skipped.actors`；不支持的 cue 记录 `skipped.kinds` | 单测 + 回执 |
| T4 | 时长与回执：≤30s 执行；超长 `budget_exceeded`；`completed` 可带 `skipped` | 单测 |
| T5 | 能力清单与执行器一致：清单只列可被桌宠执行的场戏（≤30s） | 单测 |
| T6 | 字幕按播放进度上屏：帧开始播放才中继；静音帧不中继；同句碎片仍先拼接 | 单测 + 50 条/批量抽样 |
| T7 | 真机：`pet_perform(sceneId)` 返回 `completed`；气泡与音频起点一致 | 真机 CDP |

**不做**：多角色同台演出、分支条件求值、内联 beats 执行、舞台录制导出。

## 2. 场戏执行

### 2.1 输入与查询

- `{kind:'scene', sceneId}`：`sceneId` 必须存在于能力清单 `scenes[]`；
- `{kind:'scene', beats}`：直接返回 `unsupported_avatar`，`detail = 'inline-scene-unsupported'`；
- 未知名：`unknown_capability` + `missing:[{kind:'scene', id}]`；
- 场景来源：`BUILT_IN_SCENES`（与清单同一注册表）。

### 2.2 cue 映射

新增纯函数 `apps/web/src/features/pet/stage/directive/scene-plan.ts`：

```ts
planPetScene(scene, { translate?, random? }): {
  steps: Array<{ atMs: number; directive: PetPerformanceAction }>;
  durationMs: number;
  skipped: { kinds: string[]; actors: string[] };
}
```

| cue | 执行 | 备注 |
|---|---|---|
| `motion` | `motion` | `direction` 忽略 |
| `pose` | `pose` | `fadeMs` 忽略 |
| `expression` | `expression` | 保留 `holdMs` |
| `prop` | `prop` | attach/detach/show/hide/use/place；hold→attach；give/put-away 跳过 |
| `move` | `move` | 优先 `to`；`target:'center'` → 中央槽位；其余 legacy target 跳过 |
| `camera` | `camera` | `target` 原样透传 |
| `line` | `say` | `pickPetLine(pool)` + i18n；无法翻译则跳过 |
| `speak` | `say` | 优先显式 `text`，否则 pool |
| `sequence` | 展开为多步 | `at = beat.at + step.at`；gesture/behavior 记录跳过 |
| `look` / `gesture` / `behavior` / `sound` / `branch` | 跳过 | 记录 `skipped.kinds` |
| `effect` / `emit` | 跳过 | 记录 `skipped.kinds` |
| `wait` | 无动作 | 仅时间轴 |

### 2.3 多席过滤

- 当前 actor：`scene.cast?.[0] ?? null`（单形象桌宠按 cast 首位兜底）；
- `cue.actor` 缺省或等于当前 actor → 执行；
- 其他 actor → 跳过并记录 `skipped.actors`；
- 过滤后无可执行步骤 → `unsupported_avatar`，`detail` 说明原因。

### 2.4 时长与回执

- `durationMs = max(atMs + estimatePerformanceActionMs(directive))`；
- `> PET_PERFORMANCE_MAX_SEQUENCE_MS (30s)` → `budget_exceeded`，不执行；
- 执行复用 `startPetSequence`；`completed` 回执可带 `skipped`（M0 已冻结字段）；
- 门控（安静/睡眠/勿扰）、停止、唤醒逻辑与 sequence 一致。

### 2.5 清单一致性

- `getPetCapabilityManifest().scenes` 只列 `sceneDurationMs <= 30s` 的场戏；
- 这些场戏必须能 plan 出至少一步，且 `durationMs <= 30s`；
- 长演出模板（72–96s）不进入桌宠能力清单，避免「查得到、演不了」。

## 3. 字幕播放对齐

### 3.1 播放队列

`AudioPlaybackQueue` 构造器新增第三参数：

```ts
onFrameStart?: (frame: VoiceAudioFrame) => void
```

- 仅 `frame.audio` 非空且真正开播时调用；
- 调用时机在 `player.play(frame)` 之前（音频起点）；
- 静音帧（`audio=null`）不调用；
- cancel 后旧代际帧不再触发。

`useVoicePlayback` 增加 `subscribeFrameStart(sink): () => void`，与 `subscribeLevel` 同模式。

### 3.2 中继改造

- `useChatVoiceCompanion`：`onAudio` 只入队，不再立即 `relayPerformance`；
- `useChatPetRelay`：订阅 `subscribeFrameStart`，仅桌宠打开时把帧交给字幕中继；
- `usePetVoiceRelay` 的碎片拼接/舞台说明过滤/句末换行逻辑保持不变；
- 批量 5 句回复：气泡按播放顺序逐句出现，不再末尾集中闪。

## 4. 测试

| 层 | 用例 |
|---|---|
| scene-plan | 逐 cue 映射；actor 过滤；跳过记录；时长；line 翻译缺失跳过；prop/move legacy 退化 |
| manifest | 清单 scenes 全部 plan 非空且 ≤30s；长模板不在清单 |
| directive | 内联 beats → inline detail；未知 scene → missing；超长 → budget_exceeded；completed 带 skipped |
| 播放队列 | 帧开始回调只对有声帧触发；晚于入队；cancel 后不触发 |
| 真机 | `pet_perform(sceneId)` 回 completed；50 条语音 + 5 句批量气泡起点对齐 |

## 5. 风险与对策

| 风险 | 对策 |
|---|---|
| 场戏引用清单外动作/道具 | plan 后用 `findMissingCapabilities` 再校验一次 |
| 多席场戏只剩零散 cue | 无可执行步骤时明确 `unsupported_avatar`，不静默成功 |
| 超长模板破坏「可执行」承诺 | 清单过滤 ≤30s；长模板留在舞台/导演台 |
| 字幕从合成驱动改播放驱动后丢句 | 帧开始回调 + 原碎片拼接；静音帧跳过即可 |
| 播放取消后仍上屏 | cancel 代际作废旧帧，回调不再触发 |

## 6. 实际结果（2026-12-02）

- 新增 `stage/directive/scene/` 子域（plan + barrel），directive 目录维持 11 个直接文件。
- 清单过滤：能力清单 11 场戏（`moment.*` / `ambient.whisper` / `pool.*`）；72–96s 演出模板与引用缺失 pose 的场戏不进入桌宠清单。
- 单测：scene-plan 8 用例、manifest 8、directive 场景 4 + 原 10、播放队列新增 1，合计 63 用例 PASS。
- 门禁：`typecheck` 18 任务全绿；`check:lines` / `check:structure` / `check:cycles` 通过。
- 真机（CDP）：
  - `pet_perform({kind:'scene', sceneId:'moment.bow'})` → `completed`，耗时约 2.2s，`skipped.kinds=[look,behavior]`；
  - 字幕冒烟：同一条多分句回复，气泡首段在 5.5s 出现，第二段在 8.7s 追加，均处于 speaking 期间；结束后清空；
  - 50 条逐轮 + 5 句批量抽样留 M5 验收统一采样。
- 说明：`speak` 也映射为 say；`lighting` 无对应 cue，暂只支持 camera cue。

