# v6.0 表演模型：把「动作」升级成「演出谱」

> 目标：定义一套能让三席角色演完整段戏的最小契约，同时保证旧剧本零回归。
> 原则：**先扩 cue，再扩内容**；所有新 cue 必须可降级、可校验、可单测。

## 1. 现有分层与缺口

```text
L1 Pose        静态骨骼姿态（~70）
L2 Motion      关键帧片段（23）
L3 Behavior    enter/loop/exit 阶段（15）
VRMA Clip      导入动作，四段（a_start / b_loop / c_end / single）
Scene          剧本：beats(时间) + cue(动作/表情/台词/道具)
Stage          2D 百分比槽位 + 固定相机
```

缺口在两个位置：

1. **L2 与 Scene 之间没有「段落」**：一次 cue 只能发一个动作，无法编排「鞠躬 → 停顿 → 抬头」；
2. **Scene 到 Stage 之间没有空间信息**：没有走位、朝向、镜头，所以永远是正面站桩。

v6.0 在这两处各加一层，不改动已有分层语义。

## 2. 新增概念：演出谱（Performance Score）

- 剧本（Scene）仍是**创作单位**：作者/模型写 beats；
- 演出谱是**执行单位**：由 beats 编译出的有序轨道（身体 / 空间 / 道具 / 镜头 / 声音），供导演按时间驱动；
- 编译是纯函数，可在单测里断言，不依赖渲染。

```ts
interface PerformanceScore {
  sceneId: string;
  durationMs: number;
  tracks: {
    body: BodyStep[];      // sequence / pose / gesture / motion / behavior
    space: SpaceStep[];    // move / facing / stage-position
    props: PropStep[];     // hold / use / give / place
    camera: CameraStep[];  // preset / target / hold
    audio: AudioStep[];    // bgm / sfx
    face: FaceStep[];      // expression / look
    lines: LineStep[];     // 台词与停顿
  };
}
```

好处：校验（cue 合法性、成对性、时长）在编译期一次做完；运行时只按轨道执行，不需要理解剧本语义。

## 3. cue 扩展（schema v2）

现有 15 种 cue 中，`sound / effect / move / emit` 是「类型保留、运行期忽略」。v6.0 启用其中三个，并新增 `sequence` 与 `camera`。

### 3.1 动作段落 `sequence`

```ts
{
  kind: 'sequence',
  steps: [
    { at: 0,    motion: 'motion.bow' },
    { at: 1200, wait: 400 },
    { at: 1600, pose: 'pose.chin-rest', fadeMs: 200 },
    { at: 2800, gesture: 'nod', intensity: 0.8 },
  ],
  totalMs: 3600,
  interrupt: 'all',
}
```

规则：

- `at` 必须严格递增；`totalMs` 与最后一步的结束时间对齐；
- 同一步骤只能有一个身体通道（motion / pose / gesture / behavior 四选一）；
- 与 `behavior` 冲突时，`sequence` 优先（一次性演出压过状态机）；
- 超过 8 步的编排建议拆成多个 sequence，避免单条不可读。

### 3.2 走位 `move`

```ts
{
  kind: 'move',
  to: { slot: 'center' } | { x: 0.3, z: -0.2 } | { near: 'actor:ranka' },
  facing?: 'camera' | { actor: 'actor:xuetuan' } | { angle: 1.57 },
  durationMs: 1200,
  speed?: 'walk' | 'run' | 'shuffle',
}
```

- 坐标单位：小剧场 3D 空间用米；2D 槽位布局用 0..1 比例，由编译期映射；
- 走位只在小剧场 3D 舞台启用；聊天主界面与桌宠保持原位；
- 终点必须落在舞台可行走区域内，越界在编译期拒绝。

### 3.3 镜头 `camera`

```ts
{ kind: 'camera', preset: 'wide' | 'medium' | 'close' | 'over-shoulder' | 'follow', target?: 'actor:ranka' | 'prop:teacup', durationMs: 600 }
```

约束：

- 默认 `wide`；镜头切换最短停留 800ms，同一场不超过 8 次；
- `close` 只允许对准当前发言者或指定道具；
- 镜头与走位可并行，但 `follow` 与 `move` 同时存在时以 `follow` 为准。

### 3.4 道具动作扩展

当前只有 `attach / detach / show / hide`。扩展为：

| 动作 | 语义 | 需要 |
|---|---|---|
| `hold` | 拿起并保持 | 手持道具 + 持物姿势 |
| `use` | 使用一次（倒水、翻页、弹奏、书写） | 道具动画白名单 + 动作绑定 |
| `give` | 递给另一个角色 | 目标角色 + 交接点 |
| `place` | 放到桌面/地面 | 场景道具坐标 |
| `put-away` | 收起 | — |

新增 `pair`（组合）：`{ base: 'stool', on: 'guitar' }`，用于「凳子 + 吉他」这类需要一起出现的道具。

## 4. 演出类型（ShowType）

```ts
type ShowType = 'dialogue' | 'song' | 'dance' | 'skit';
```

| 类型 | 组成 | 依赖的新能力 |
|---|---|---|
| dialogue 对话剧 | 台词 + 表情 + 手势 + 少量走位 | move、camera |
| song 唱歌 | BGM + 节拍口型 + 手势编排 + 麦克风道具 | sound、sequence、prop |
| dance 舞蹈 | 动作序列 + 走位 + 灯光切换 | sequence、move、effect |
| skit 小品 | 多角色对手戏 + 道具 + 走位 + 音效 | 全部 |

每种类型提供**模板**（参数化：角色、主题、时长、道具），生成器只填参数与台词，不自由发挥动作序列。

## 5. 与现有生成链路的关系

现在生成器被提示词限制为「9 类 cue、60–150 秒、8–80 beat」。v6.0 分两步：

1. **M0–M3**：保持生成器不变，新 cue 只对手写剧本开放（先把手写剧集演好）；
2. **M4–M5**：按 ShowType 给生成器开放对应的 cue 子集（song 才允许 sound，dance 才允许 move/effect），并加编译期校验。

这样避免「生成器先放开、运行时还没实现」的悬空状态。

## 6. 兼容与降级

- 旧剧本没有新 cue，编译结果与现在等价；
- Live2D 只支持 pose/gesture/expression/line，遇到 move/camera/sequence 时降级为「原地 + 单动作」；
- 舞台 2D 布局模式忽略 move/camera，保留槽位站位；
- 降低能力时记一条 `unsupported` 观测，不抛错、不中断演出。

## 7. 单测与校验点

| 对象 | 断言 |
|---|---|
| schema | 新 cue 的 zod 校验；非法 at/totalMs/越界坐标拒绝 |
| 编译 | beats → score 的轨道顺序与时长对齐 |
| 调度 | sequence 内步骤按 at 触发；被打断时回到 idle |
| 空间 | 走位终点在可行走区域；朝向插值连续 |
| 镜头 | 切换频率与最短停留限制 |
| 道具 | 成对出现；give 的双方都在场；pair 同时挂载 |
| 降级 | Live2D / 2D 舞台对新 cue 的忽略行为 |

## 8. 数据模型草案

```ts
// 剧本
interface Scene {
  id: string;
  showType: ShowType;          // 新增
  beats: Beat[];               // 既有
  cast?: string[];             // 新增：本场角色
  stage?: StagePreset;         // 新增：站位/背景/灯光
}

// 动作包（内容）
interface MotionPack {
  id: string;
  version: string;
  license: 'CC0-1.0' | 'self';
  clips: Array<{ id: string; file: string; segment: 'a_start'|'b_loop'|'c_end'|'single'; tags: string[] }>;
}
```

动作包复用 VRMA 管线与四段调度；`tags` 供生成器按语义挑选（如 `greet` `think` `celebrate`）。

## 9. 取舍说明

- **为什么用 sequence 而不是让模型直接写骨骼**：骨骼级生成不可控且无法校验，段落级是可控与表现力的平衡点；
- **为什么镜头先做预设而不是自由运镜**：预设可校验、可测试，自由运镜需要轨道编辑器，超出 v6.0 范围；
- **为什么走位只在 3D 小剧场**：2D 槽位布局是聊天/会议场景的既有契约，混入走位会破坏现有 E2E 与布局稳定性。
