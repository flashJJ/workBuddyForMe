# M4 演出类型模板 · 实施规格

> 状态：✅ 已批准并完成（2026-11-30）。实现与验证结果见下方文件改动与 `04-milestones-and-tests.md` §6。
> 原则：模板是纯函数（参数 → Scene v2），不依赖渲染与 i18n 文案；先保证可编译、可校验、可单测，再谈舞台合成。

## 1. 目标与边界

| 任务 | 交付 |
|---|---|
| T4.1 | `dialogue` 模板：台词 + 表情 + 手势 + 走位 + 镜头 |
| T4.2 | `song` 模板：BGM 音轨 + 节拍口型计划 + 手势 + 麦克风道具 |
| T4.3 | `dance` 模板：动作序列 + 走位 + 灯光（≥8 个不重复动作） |
| T4.4 | `skit` 模板：2–3 人对手戏 + 道具 + 递接 + 对视 |
| T4.5 | 参数化：角色 / 主题 / 时长 / 道具 / 台词 / BPM / 种子 |

**本期不做（留 M5）**：

- 生成器按 ShowType 开放 cue 子集（`generation/constants.ts` 不动，旧生成零回归）；
- 三席同台合成、镜头/灯光真实渲染、BGM 实际发声（模板只产出演出谱可消费的 cue）；
- 剧场日记、入口与排期。

**真机样例口径**：4 个样例注册为内置场景（`triggers: []`），dev 下用 `__petDebug.playScene('show.*.sample')` 播放；单形象执行链路真机可见，多角色合成随 M5 舞台验收。

## 2. 数据流

```mermaid
%%{init: {"themeVariables": {"fontSize": "14px"}, "flowchart": {"wrappingWidth": 600, "htmlLabels": false, "nodeSpacing": 30, "rankSpacing": 30}}}%%
flowchart LR
  P["ShowTemplateParams<br/>角色/主题/时长/道具"] --> V["validateShowTemplateParams"]
  V -->|非法| E["ShowTemplateParamError"]
  V -->|合法| R["renderShowTemplate(type, params)"]
  R --> D["dialogue / song / dance / skit 纯函数"]
  D --> S["Scene v2"]
  S --> C["compilePerformanceScore"]
  S --> W["web validateScene（白名单/预算）"]
  S --> B["内置样例场景（dev 播放）"]
```

## 3. 公共 API（shared）

目录：`packages/shared/src/schemas/script/performance/templates/`

```ts
export interface ShowTemplateParams {
  id: string;                      // 场景 id，≤80
  theme: string;                   // 主题，1..40，参与确定性变体
  cast: readonly string[];         // 1–3 人；裸 id 自动补 actor:
  durationMs: number;              // 30_000..180_000
  props?: readonly string[];       // ≤4，按模板语义消费
  linePool?: PetLinePoolId;        // 缺省按类型选池
  lines?: readonly string[];       // ≤20 条，每条 ≤200 字；有则用 speak
  bpm?: number;                    // song 用，40..200，缺省 96
  seed?: number;                   // 缺省 1
}

export interface ShowTemplateResult {
  scene: Scene;
  showType: ShowType;
  title: string;
  theme: string;
  cast: string[];
}

export function validateShowTemplateParams(
  showType: ShowType,
  params: ShowTemplateParams,
): string[];
export function renderShowTemplate(
  showType: ShowType,
  params: ShowTemplateParams,
): ShowTemplateResult;
export function buildDialogueTemplate(params: ShowTemplateParams): Scene;
export function buildSongTemplate(params: ShowTemplateParams): Scene;
export function buildDanceTemplate(params: ShowTemplateParams): Scene;
export function buildSkitTemplate(params: ShowTemplateParams): Scene;
```

规则：

- `cast` 去空格、去重、裸 id 补 `actor:`；`skit` 必须 2–3 人，其余 1–3 人；
- 非法参数抛 `ShowTemplateParamError`（`issues: string[]`），M5 回退链可捕获后降级；
- 所有场景 `schemaVersion: 2`、`showType`、`cast`、`stage.positions` 齐备；
- 每条 beat 的 `at` 升序且 `< durationMs`；最后 3 秒内收尾，保证编译时长贴近目标；
- 默认用 `line` cue（i18n 台词池）；传 `lines` 时改为 `speak`（`tts: true`）；
- 主题通过 `hash(theme + seed)` 轮换动作/表情/手势，保证同参数结果稳定、不同主题有差异。

## 4. 各模板编排

### 4.1 dialogue

- 台词数 `clamp(round(duration/12s), 3, 12)`，等距排布；
- 每句配表情（joy/neutral/smirk/surprise 轮换）与手势（nod/tilt/glanceLeft/glanceRight）；
- 每 3 句插一个 `motion`（think / palm-up / tidy-hem / nod-slow）；
- 1/3 处 `move`：多人靠近对手并 `facing: { actor }`，单人回 center 并 `facing: 'camera'`；
- 镜头：wide(0) → medium(中段，target 主角) → close(末段，target 主角)。

### 4.2 song（含 `songBeatPlan`）

```ts
export interface SongBeat { index: number; at: number; strong: boolean; }
export interface SongBeatPlan {
  bpm: number;
  beatMs: number;
  barMs: number;
  beats: SongBeat[];
  strongBeats: number[];
}
export function songBeatPlan(bpm: number, durationMs: number, beatsPerBar?: number): SongBeatPlan;
```

- 默认 96 BPM、4/4；`beatMs = 60000 / bpm`，强拍为每小节第一拍；
- `sound` cue 在 0 拍入 BGM（`bgm:theme-warm`，volume 0.3），进演出谱 audio 轨；
- 麦克风：`hold`(0) → `use`(第 1 小节) → `put-away`(结束前 2 拍)；道具 id 取 `props[0] ?? 'microphone'`；
- 口型：每个小节首拍放一条 `line`/`speak`，`ms = barMs - 200`；测试断言所有口型 `at % beatMs === 0` 且落在强拍；
- 手势每 2 小节一次（wave-left / clap / shy 轮换）；镜头 wide → close(主角) → medium。

### 4.3 dance

- 4 段 `sequence`，每段 8 步、步距 1600ms、`totalMs = 12800`；
- 动作池 8 条：wave-left / clap / stomp / side-stretch / head-tilt-curious / nod-slow / palm-up / salute；
- 每段按种子轮换顺序，整场 32 步，不重复动作数 = 8；
- 段首 `move` 到 left/center/right 轮换并 `facing: 'camera'`；镜头 wide/medium/follow 轮换；
- `stage.lighting = 'cool'`（同时保留 ShowType 派生默认）。

### 4.4 skit

- `cast` 2–3 人；`props[0..1] ?? ['table','teacup']` 作为 `base + hand`；
- 关键节点按目标时长百分比排布：0% 开场、2% A 靠近 B、6% `show` base、8% `hold` hand + `pair`、12% `use`；
- 38% `give` hand 给对手（target ∈ cast），42% 对手接话；96% `hide` base 收场；
- 每次靠近都带 `facing: { actor: 对手 }`，测试断言 target 均在 cast 内；
- 台词在剩余节点轮换说话人，2 人时 A/B 交替，3 人时插入第三人反应句。

## 5. 文件改动

### 新增（shared）

| 文件 | 内容 |
|---|---|
| `packages/shared/src/schemas/script/performance/templates/types.ts` | 参数/结果/错误/校验常量 |
| `.../templates/common.ts` | 归一化 cast、hash/轮换、位置表、beat 工具 |
| `.../templates/song-plan.ts` | `songBeatPlan` 纯函数 |
| `.../templates/dialogue.ts` | `buildDialogueTemplate` |
| `.../templates/song.ts` | `buildSongTemplate` |
| `.../templates/dance.ts` | `buildDanceTemplate` |
| `.../templates/skit.ts` | `buildSkitTemplate` |
| `.../templates/validate.ts` | `validateShowTemplateParams` + 断言 |
| `.../templates/index.ts` | barrel + `renderShowTemplate` 分发 |
| `.../templates/templates.test.ts` | dialogue/song/校验/节拍对齐 |
| `.../templates/templates-stage.test.ts` | dance/skit/参数化差异 |

### 修改

| 文件 | 改动 |
|---|---|
| `packages/shared/src/schemas/script/performance/index.ts` | `export * from './templates'` |
| `scripts/avatar/generate-props.mjs` | 新增 `microphone()`；支持 `--only=<name>` 只导出指定道具 |
| `apps/web/public/props/microphone.glb` | 由脚本生成（自建占位，CC0） |
| `apps/web/src/features/avatar/vrm/props/prop-manifest.ts` | 注册 `microphone`：hand、`raise` 动画、`pose.prop-hold` |
| `apps/web/src/features/avatar/script/scenes/templates.ts` | 4 个样例场景（`show.dialogue/song/dance/skit.sample`） |
| `apps/web/src/features/avatar/script/scenes.ts` | 样例并入 `BUILT_IN_SCENES` |
| `apps/web/src/features/avatar/script/scenes/__snapshots__/golden.test.ts.snap` | 更新 golden 快照 |
| `docs/plan/v6.0/04-milestones-and-tests.md` | M4 状态、真机口径与 M5 边界 |

## 6. 验证

```powershell
pnpm --filter @wbfm/shared exec vitest run src/schemas/script/performance
pnpm --filter @wbfm/web exec vitest run src/features/avatar/script/scenes src/features/avatar/script/validation
pnpm check
pnpm test:unit
```

测试断言：

1. 参数校验：空 cast / skit 单人 / 时长越界 / props>4 / 重复 cast / bpm 越界均报 issue；
2. 每个模板产物通过 `sceneSchema.parse` 与 `compilePerformanceScore`；
3. dialogue ≥3 条台词，且含 expression / gesture / move；
4. song 的 `sound@0`、麦克风 hold→use→put-away 顺序、口型全部对齐强拍；
5. dance 展开后不同 motion ≥8，含 move 与 `lighting === 'cool'`；
6. skit 的 `give.target`、所有 `move.facing.actor` 都在 cast 内，`pair` 只出现一次，道具预算 ≤4；
7. 参数化：改 cast/时长/props 产物不同；同参数两次渲染完全一致；
8. web lint：4 个样例 `validateScene` 零丢弃，golden 快照显式更新。

## 7. 风险与对策

| 风险 | 对策 |
|---|---|
| shared 模板引用未注册道具 | 默认只用自建 `microphone` 与 `table+teacup`；自定义 props 由 web 校验兜底 |
| 样例进入内置池导致旧 golden 失败 | 显式更新快照并在提交说明标注 |
| 90 秒编排动作稀疏 | dance 4×8 步、song 按小节、dialogue 每 12 秒一句，保证全程有反馈 |
| 多角色真机不可见 | 文档写明单形象执行 + M5 三席合成验收，不夸大完成度 |
| 生成器提前放开 cue | 本期不改 `generation/constants.ts`，M5 单独做零回归验证 |

## 8. 完成定义

- T4.1–T4.5 全部有实现与测试；
- `pnpm check`、`pnpm test:unit` 全绿；
- 提交 `feat(script): 演出类型模板（M4）`，仅推送 `tencent`；
- 更新 M4 状态后汇报，再进入 M5。
