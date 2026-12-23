# 内置原创动作（WorkBuddyForMe 自创 CC0）

v7.71 后续验证：3 条由项目自创关键帧烘焙的 VRMA（`vrma:original-*`），随安装包内置，仅用于角色表演（`preview,story`），不进入默认待机池。生成过程不读取、不采样任何第三方 VRMA 数据。

- 来源关键帧：`scripts/motion/pilots/pilot-{wave,bow,clap}.json`（`origin=self-authored`）
- 生成命令：`node scripts/motion/procedural-to-vrma.mjs scripts/motion/pilots apps/web/public/motions/original`
- 静态检查：`node scripts/motion/inspect-vrma.mjs apps/web/public/motions/original`
- 许可：**CC0 1.0**（作者 WorkBuddyForMe；独立于项目代码许可）
- 登记：`ASSETS-LICENSE.md`「内置原创动作（WorkBuddyForMe 自创 CC0）」；`pnpm check:assets` 逐文件校验

| 文件 | 动作 | 时长 | SHA-256 |
|---|---|---|---|
| `wbfm-wave.vrma` | 原创 · 挥手 | 1.60s | `9601171396401f7812c071cd42c472b652f79637613602894434121800bd647d` |
| `wbfm-bow.vrma` | 原创 · 鞠躬 | 2.00s | `8ebed60f6fbb3488b2df9f42e62f35d469aa099a860350d8c2309485e68abf1a` |
| `wbfm-clap.vrma` | 原创 · 鼓掌 | 1.80s | `899973fb101fae6e8046c6b7eb8bbe071e07a1376eac62490445d3f40ac25cfe` |

动态评审：VRM0（`vrm:builtin:xuetuan`）与 VRM1 隔离真机单次播放、帧审计与清理证据见 `docs/plan/archive/v7/v7.71/evidence/original-pilots-dynamic-20261223.json`。未覆盖：循环接缝（当前三条均 `loopQuality=not-applicable`）、长跑与主观观感细评。
