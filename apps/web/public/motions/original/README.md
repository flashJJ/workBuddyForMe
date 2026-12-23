# 自创内置动作（self-authored，CC0-1.0）

v7.27：4 个自创动作经 `scripts/motion/procedural-to-vrma.mjs` 烘焙为 VRMA 随包内置，仅用于 `preview` / `story`（`access: ['preview','story']`，不进入默认待机池）。源 JSON 保留在 `scripts/motion/sources/gesture/`，双 rig 无头探针与仓库内工作台预览见 `docs/plan/v7.25`、`docs/plan/v7.26`。

- 来源：WorkBuddyForMe 自创（关键帧手写/程序化生成），无第三方动作数据
- 作者：WorkBuddyForMe
- 许可：**CC0-1.0**（origin `self-authored`；可随项目与安装包分发）
- 目录记录：`apps/web/src/features/avatar/motion/builtin-original.ts`

| 文件 | 动作 ID | 显示名 | 源 JSON | SHA-256 | 字节 | 时长 | 用途 |
|---|---|---|---|---|---:|---:|---|
| `self.gesture.beckon.vrma` | `vrma:self.gesture.beckon` | 自创 · 招手/过来 | `scripts/motion/sources/gesture/beckon.json` | `c831dab545d14422ed2f6e5f2bcb5ee339ee081994ae8a40f6dd83b5e1aa3e02` | 24792 | 1.6s | gesture |
| `self.gesture.please.vrma` | `vrma:self.gesture.please` | 自创 · 拜托/合掌 | `scripts/motion/sources/gesture/please.json` | `cb1417c739e6bf894fca4501ceeaad264c12386fda1eaad28d1bd8bbe42dec32` | 23808 | 2.4s | gesture |
| `self.gesture.stop-no.vrma` | `vrma:self.gesture.stop-no` | 自创 · 伸手制止 | `scripts/motion/sources/gesture/stop-no.json` | `eca4e123c13c86c25c9c8df1e40f7d43f215d4d6b92d6b6ada0ac6dff7635e11` | 13384 | 1.8s | gesture |
| `self.emotion.dejected.vrma` | `vrma:self.emotion.dejected` | 自创 · 低落垂头 | `scripts/motion/sources/gesture/dejected.json` | `7fec8a8cb9ec27559493cfece14cd13dd2eb8afce5c3cb50158adc6ab2d3b6e6` | 20576 | 2.4s | reaction |

## 评审边界

- 已通过：`inspect-vrma` 静态检查；VRM0/VRM1 双 rig `analyze-vrma-joints`（errors=0 / warnings=0、语义与 expectations 全 met）；仓库内工作台定格预览人工确认。
- 待补：隔离 Electron 真机长跑（`pet.perform` 回执/帧审计/清理/与说话视线道具共存）与人工多视角评审；在此之前不把 4 条加入 `idlePool`，也不宣称已完成真机批准。
- 若替换或重新烘焙源 JSON，必须同步更新本表、`ASSETS-LICENSE.md`、`builtin-original.ts` 的 checksum/byteLength/durationMs 与测试。
