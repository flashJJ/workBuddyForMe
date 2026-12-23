# 自创内置动作（self-authored，CC0-1.0）

v7.27：4 个自创动作经 `scripts/motion/procedural-to-vrma.mjs` 烘焙为 VRMA 随包内置；v7.31：追加 tremble、ok、count-fingers 三条；v7.32：追加 nuzzle、sit-down、stand-up 三条，共 10 条。均仅用于 `preview` / `story`（`access: ['preview','story']`，不进入默认待机池）。源 JSON 保留在 `scripts/motion/sources/gesture/`，双 rig 无头探针与仓库内工作台预览见 `docs/plan/v7.25`、`docs/plan/v7.26`、`docs/plan/v7.29`、`docs/plan/v7.30`、`docs/plan/v7.31`、`docs/plan/v7.32`。

- 来源：WorkBuddyForMe 自创（关键帧手写/程序化生成），无第三方动作数据
- 作者：WorkBuddyForMe
- 许可：**CC0-1.0**（origin `self-authored`；可随项目与安装包分发）
- 目录记录：`apps/web/src/features/avatar/motion/builtin/original.ts`

| 文件 | 动作 ID | 显示名 | 源 JSON | SHA-256 | 字节 | 时长 | 用途 |
|---|---|---|---|---|---:|---:|---|
| `self.gesture.beckon.vrma` | `vrma:self.gesture.beckon` | 自创 · 招手/过来 | `scripts/motion/sources/gesture/beckon.json` | `c831dab545d14422ed2f6e5f2bcb5ee339ee081994ae8a40f6dd83b5e1aa3e02` | 24792 | 1.6s | gesture |
| `self.gesture.please.vrma` | `vrma:self.gesture.please` | 自创 · 拜托/合掌 | `scripts/motion/sources/gesture/please.json` | `cb1417c739e6bf894fca4501ceeaad264c12386fda1eaad28d1bd8bbe42dec32` | 23808 | 2.4s | gesture |
| `self.gesture.stop-no.vrma` | `vrma:self.gesture.stop-no` | 自创 · 伸手制止 | `scripts/motion/sources/gesture/stop-no.json` | `eca4e123c13c86c25c9c8df1e40f7d43f215d4d6b92d6b6ada0ac6dff7635e11` | 13384 | 1.8s | gesture |
| `self.emotion.dejected.vrma` | `vrma:self.emotion.dejected` | 自创 · 低落垂头 | `scripts/motion/sources/gesture/dejected.json` | `7fec8a8cb9ec27559493cfece14cd13dd2eb8afce5c3cb50158adc6ab2d3b6e6` | 20576 | 2.4s | reaction |
| `self.emotion.tremble.vrma` | `vrma:self.emotion.tremble` | 自创 · 害怕发抖 | `scripts/motion/sources/gesture/tremble.json` | `67131560693cdb3172e11ac0e3c3db67d1dcedf7968a68537bb934cd36ff4147` | 20540 | 2.4s | reaction |
| `self.gesture.ok.vrma` | `vrma:self.gesture.ok` | 自创 · OK 手势 | `scripts/motion/sources/gesture/ok.json` | `70abe9c9d170b5c1e7081d9502f84232b1aababcf0d3c9b4c48ba80497508101` | 20972 | 2.0s | gesture |
| `self.gesture.count-fingers.vrma` | `vrma:self.gesture.count-fingers` | 自创 · 数数 | `scripts/motion/sources/gesture/count-fingers.json` | `34da1f4b32464212ca1a4bd82ad8495c5232ec289849b91358cef0d4e3353249` | 31824 | 3.0s | gesture |
| `self.emotion.nuzzle.vrma` | `vrma:self.emotion.nuzzle` | 自创 · 依偎/蹭蹭 | `scripts/motion/sources/gesture/nuzzle.json` | `1c9ddbe50b267d10f92f7742699768cd7ab003dde328b67ae6777ade8a458258` | 21556 | 2.6s | reaction |
| `self.posture.sit-down.vrma` | `vrma:self.posture.sit-down` | 自创 · 坐下（过渡） | `scripts/motion/sources/gesture/sit-down.json` | `1160b6cd2999ffd24c9040f06f01b770ea01b73af7d817575653ef0ca689240a` | 23304 | 2.2s | gesture |
| `self.posture.stand-up.vrma` | `vrma:self.posture.stand-up` | 自创 · 站起（过渡） | `scripts/motion/sources/gesture/stand-up.json` | `f57b6c1eed8ea38266963a1c4d76e97c3e618bdde3831f61515e3c1f53e1c3fa` | 21944 | 2.0s | gesture |

## 评审边界

- 已通过：`inspect-vrma` 静态检查；VRM0/VRM1 双 rig `analyze-vrma-joints`（errors=0 / warnings=0、语义与 expectations 全 met）；仓库内工作台定格预览人工确认。
- 待补：隔离 Electron 真机长跑（`pet.perform` 回执/帧审计/清理/与说话视线道具共存）与人工多视角评审；在此之前不把 10 条加入 `idlePool`，也不宣称已完成真机批准。
- 若替换或重新烘焙源 JSON，必须同步更新本表、`ASSETS-LICENSE.md`、`builtin/original.ts` 的 checksum/byteLength/durationMs 与测试。
