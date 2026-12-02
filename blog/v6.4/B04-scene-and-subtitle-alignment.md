# 场戏能执行了，字幕跟着声音走了

这一版修了两个「契约与实现不一致」的问题：

1. 能力清单里列了场戏，执行器却统一回 `unsupported_avatar`——模型查得到，演不了；
2. 字幕在 TTS 合成完成的瞬间就上屏，而音频还在队列里排队——批量回复时气泡会在末尾集中闪一下。

两个问题的共同点是：**承诺和实际走的不是同一条路径**。

## 场戏：从 cue 到指令序列

场戏（`Scene`）是声明式的，由 beat 和 cue 组成；桌宠执行器只认单步指令。中间缺一个转换层。

新增一个纯函数：

```ts
planPetScene(scene, { translate, random }): {
  steps: Array<{ atMs: number; directive: PetPerformanceAction }>;
  durationMs: number;
  skipped: { kinds: string[]; actors: string[] };
}
```

映射规则尽量复用已有执行器：

| cue | 执行 |
|---|---|
| `motion` / `pose` / `expression` | 对应单步指令 |
| `prop` | `prop`，只保留 attach/detach/show/hide/use/place |
| `move` | `move`，优先 `to`，`center` 走中央槽位 |
| `camera` | `camera`，preset 必须在清单内 |
| `line` / `speak` | `say`，走 line pool + i18n |
| `sequence` | 展开为子步骤，递归上限 2 层 |
| `look` / `gesture` / `behavior` / `sound` / `branch` | 跳过，记入 `skipped.kinds` |

跳过不是静默失败。回执里带 `skipped`，工具层可以给模型一行摘要：

```json
{ "status": "completed", "skipped": { "kinds": ["look", "behavior"], "actors": [] } }
```

## 多席与预算

桌宠只有一个形象，所以只执行 `actor` 缺省或等于当前 actor 的 cue；其他席位的 cue 记入 `skipped.actors`。过滤后一个可执行步骤都没有，才返回 `unsupported_avatar`。

时长按最后一个 beat 的 `at` 加动作估算；超过 30 秒返回 `budget_exceeded`，不截断执行——半场戏比不演更糟。

能力清单也收了口：只列「能 plan 出步骤、且总时长 ≤30 秒」的场戏。72–96 秒的舞台演出模板不进入桌宠清单，避免再次出现「查得到、演不了」。

## 字幕：从合成驱动改播放驱动

原来的链路是：

```text
SSE voice_audio 帧到达 → 立刻中继字幕 → 桌宠气泡更新
```

问题是帧到达不等于开始播放。一次回复里五句话，TTS 帧可能在末尾几百毫秒内集中涌出，气泡就会连闪五次，用户只看得到最后一句。

现在播放队列在真正开播时回调：

```ts
if (frame.audio) {
  this.onState?.('speaking');
  this.onFrameStart?.(frame); // 字幕跟音频起点
  await this.player.play(frame);
}
```

- 只有带音频的帧触发，静音帧不上屏；
- 同一句的碎片仍先拼接再下发，句末才换行；
- `cancel()` 之后旧代际的帧不再触发；
- 字幕中继从 `onAudio` 移到帧开始回调，服务端完全不用改。

## 验收用的是时间差，不是截图

单句回复看不出合成驱动和播放驱动的区别——队列空的时候，两者几乎同时发生。所以批量场景才是判据：

一条回复里放五句话，观察气泡出现的时刻：

```text
气泡 1: 山间的风停了。
气泡 2: 窗外的云慢慢散开。
气泡 3: 桌上的茶还冒着热气。
气泡 4: 我把书翻到昨天那一页。
气泡 5: 屋里的灯亮了一整晚。
首末间隔: 6085ms
末句晚于消息完成: 6088ms
```

五句按顺序出现、首末相隔 6 秒、最后一句在消息落库 6 秒后才出现——这说明气泡是跟着播放走的，不是跟着合成完成走的。

另外跑了 50 条逐轮语音抽样：每条回复、字幕中继与桌宠气泡文本逐字一致，50/50 通过。

## 取舍

- 内联 `beats` 仍然拒绝，只执行能力清单里的 `sceneId`；
- 多角色同台、分支条件求值、舞台录制导出都不在本版；
- 场戏执行失败时不回退到「随便动一下」，而是给出明确原因。

场戏和字幕都不是新功能，是把已有的承诺兑现。契约写在清单和类型里，实现就必须走到同一条路上。
