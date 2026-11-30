# v6.0 遗留项收口清单

> 关联：[README.md](./README.md) · 来源：v6.0 真机验收到 `docs/plan/v6.0/04-milestones-and-tests.md` §8.2。
> 原则：每项都有明确现状、验收口径与依赖，不把「已知限制」当完成。

## L1 3D 道具层（R5）

**现状**：✅ 已完成（2026-11-30）。剧本 `prop` cue 已从 HUD 状态接到各槽 VRM 控制器：
`resolvePropCue` 把 cue 拆成「槽位 + 动作」，`StageActor` 再调 `attachProp / showProp / useProp`，
Live2D 仍只更新 HUD 文本。

- `hold / attach`：先 show 成对承托件（`pair.base`，桌/凳/垫），再把手持件挂到 rightHand raw bone；
- `use`：等手持件就绪后重放道具自身动画（`pour / raise / strum` 等），未就绪小步重试；
- `give`：施予者 detach + 接收者 attach，跨槽即时换手；
- `put-away / detach / hide`：收起对应道具；`place` 暂退化为 show（落点仍由 manifest 决定）。

**真机证据**（截图在 [assets](./assets)）：

| 场景 | 截图 | 结论 |
|---|---|---|
| skit 茶桌 + 茶杯 | `stage-skit-props-2026-11-30.png` | 桌面在雪团右前方，茶杯握于右手；HUD「使用 teacup」 |
| skit 递接 | `stage-skit-give-2026-11-30.png` | 34.2s give 后茶杯出现在冉卡露丽右手 |
| song 持麦 | `stage-song-mic-2026-11-30.png` | 麦克风跟随右手；HUD「使用 microphone」 |
| song 收起 | `stage-song-putaway-2026-11-30.png` | 70.8s put-away 后麦克风消失；HUD「收起 microphone」 |

**预算与许可**：同屏最多 2 个道具（skit 桌 + 杯），最大 `book.glb` 252KB（≤500KB）；
manifest 全为 CC0-1.0，`ASSETS-LICENSE.md` 已登记，`check:assets` 通过。

**已知限制**：三席各自一套渲染场景，场景道具只在派发槽位内可见（skit 桌子在雪团的场景里）；
`place` 的 `slot / position` 落点尚未消费；手持道具只挂右手。若后续要跨角色共用一张桌面，
需补 stage 覆盖注册表。

## L2 动作降级清单

**现状**：已实现可读降级清单——HUD 在计数下按 `id ×次数 · 原因` 列出被拒绝的 motion/behavior/pose；
song / dance / skit 三个样例真机复核降级为 0（`motion.shy`、`motion.stomp`、`motion.side-stretch` 已放行，
侧伸展补齐手臂意图）。生成剧本里的未知动作会直接显示原因，不再只有计数。

**剩余**：清单只在 HUD 展示，未输出到 `__petDebug` 结构化快照；生成器按 ShowType 开放 cue 子集仍在 L5。

**目标**：

- 在 dev/调试面板输出 `sceneId → cueId → reason`；
- 逐条补齐缺失 motion/pose，或加入显式白名单并写明替代动作；
- 真机「N 个动作降级」为 0（白名单项不计）。

**验收**：三场景降级计数为 0；新增单测覆盖缺失动作的降级路径。

## L3 角色资产完备

**现状**：🟡 三席贴图换色完成（2026-12-01），版型与细节仍待美术。三席 VRM 的服装网格与贴图均随包分发，
`check:assets` 通过（贴图/morph/总体积在预算内），`ASSETS-LICENSE.md` 已登记 CC BY-NC-SA 4.0 与内嵌 meta。
真机正面复核（`/stage` mock cast，1600×900，见 [stage-cast-hires-2026-11-30.png](./assets/stage-cast-hires-2026-11-30.png)）：

- 冉卡露丽：灰色 T 恤 + 蓝色拼接短裤/运动鞋，贴图正常，无缺面/破洞；
- 雪团：白色连衣裙 + 蓝色滚边，贴图正常；
- 菲比：白色露肩上衣 + 米色半裙 + 黑色长靴，贴图正常。

GLB 材质审计：衣物网格全部带 baseColor 贴图；无贴图的 `material_29/30/31` 未被任何 primitive 引用（orphan），
菲比只有一撮头发用纯色材质（设计如此）。因此 v6.0 的「服装/材质缺失」在当前构建中未复现，
实际差距是**美术完成度**——三套服装偏基础款，不是代码可修的资源缺失。

**处理**：

- 明确三席为**占位资产**，不把「服装美术细节」计入 v6.1 代码验收；
- 关闭条件：替换为完成度更高的 VRM（保持骨骼命名/朝向/尺度约定），同步更新 `ASSETS-LICENSE.md`，
  并跑 `node scripts/avatar/normalize-vrm-meta.mjs --check`；
- 工程侧门禁（体积/贴图预算/license/meta）保持开启，替换后自动纳入检查。

**贴图换色试点（2026-12-01）**：三席统一走「双色调映射」换色，只改 albedo 贴图，不改骨骼/网格/表情：

| 角色 | 改动 | 对照 |
|---|---|---|
| 菲比 | 米色半裙 → 雾蓝，白上衣保持冷白 | [前](./assets/feibi-outfit-before-2026-12-01.png) · [后](./assets/feibi-outfit-after-2026-12-01.png) · [特写](./assets/feibi-outfit-after-closeup-2026-12-01.png) |
| 雪团 | 白裙 → 海盐浅蓝白，浅蓝滚边 → 深海蓝 | 共用[换色前](./assets/feibi-outfit-before-2026-12-01.png) · [后](./assets/outfit-colorway-xuetuan-2026-12-01.png) |
| 冉卡露丽 | 白 T → 奶油白，蓝色短裤 → 海军蓝 | 同上 · [后](./assets/outfit-colorway-rankaluli-2026-12-01.png) |

三席同台：[换色后全景](./assets/outfit-colorway-after-2026-12-01.png)。

- 脚本 `apps/web/scripts/outfit-recolor.mjs --model feibi|xuetuan|rankaluli`：按预设定位各席 `up` 节点的 baseColor 贴图，低饱和布面映射到 light、中高饱和映射到 accent，明度决定阴影；保留 alpha，通道夹紧防溢出；
- 链路：本地源 `assets-src/vrm/<model>.vrm` → `assets-src/vrm/outfit/<model>.vrm` → `optimize-vrm.mjs` 重打包（morph sparse + 贴图 WebP q90）；三席 7.02 / 9.38 / 5.97MB；
- 验收：`check:assets` PASS（三席合计 22.37/25MB）、`normalize-vrm-meta --check` 通过、`check:arms` 16 动作 × 3 模型全 PASS；肩颈肤色、发色、鞋袜与道具均未受影响；
- 上限：只能改配色/材质，改不了轮廓与版型细节（腰带、滚边、定向印花需要 UV 对位）；更细的设计或换版型仍走 VRoid / 美术。

**验收**：本轮记录审计结论与正面截图；替换美术后补正面/侧面/背面截图。

## L4 打包态内存复核

**现状**：✅ 已完成（2026-11-30）。`next build` + `next start`（`WBFM_MOCK_AI=1`，1600×900）复测三席舞台，
每个采样点等模型全部就绪后计时：

| 阶段 | 基线 JS heap | 贴图降载后 JS heap | 基线工作集 | 降载后工作集 |
|---|---|---|---|---|
| mock 三席静置 60s | 117–121MB | 145–155MB | 1.2–1.5GB | 1.03–1.17GB |
| skit / song / dance 峰值 | 169 / 149 / 328MB | 266 / 298 / 286MB | 1.87GB | 1.89GB |
| 回 mock 再静置 60s | 184MB | 147MB | 1.86GB | 1.32GB |

- 工作集为 headless-shell 4 个进程 WorkingSet 之和（含共享内存，绝对值偏高，看相对趋势）。
- 三次进出剧本场景未出现线性增长；降载后末端回落到 147MB / 1.32GB，全程无标签页崩溃。
- JS heap 静置略升是因为缩图后的 canvas 留在 JS 侧（8 张 1024²），GPU 贴图同步减少，稳态工作集反而更低。

**预算与降载**：

| 项 | 数值 |
|---|---|
| 三席 GLB 合计 | 22.3MB（雪团 9.3 / 冉卡露丽 6.0 / 菲比 7.0） |
| 三角形 | 313k（雪团 159k / 冉卡露丽 74k / 菲比 80k） |
| 贴图估算显存（RGBA8 + mipmap） | 665MB → **345MB**（`VRM_TEXTURE_MAX_SIZE=1024`） |
| 单模型 dev 实测日志 | 雪团 129→97MB、冉卡露丽 236→140MB、菲比 300→109MB |

- 新增 `vrm/vrm-texture-budget.ts`：VRM 加载后、首次上传 GPU 前，把最长边 >1024 的位图贴图等比缩小，
  就地替换 `texture.image`，保留 wrap/filter/colorSpace/flipY 与材质引用；MToon 的 `map / normalMap /
  shadeMultiplyTexture / matcapTexture / rimMultiplyTexture` 等槽位全覆盖（原型 getter 也能取到）。
  DataTexture / CompressedTexture / CubeTexture 跳过；绘制失败时保留原图，不黑模。
- 降载开关：贴图上限为常量 `VRM_TEXTURE_MAX_SIZE`（默认 1024）；帧率侧继续用省电档 `frameMode idle/slow`，
  换模型仍是「新模型就绪后释放旧模型」，不销毁上下文。

**剩余风险**：场景切换瞬间峰值仍约 1.9GB（新模型贴图与旧模型并存到释放完成）；再降需要纹理按需加载或共享图集，
留待后续版本，不影响本轮验收。

## L5 v6.0 其他遗留

| 项 | 现状 | 处理 |
|---|---|---|
| T5.0c 设置页逐状态引擎 UI | ✅ 已完成（2026-12-01）：`GET /api/pet/script` 增加 `engine` 快照（模型可用性/今日预算剩余/自动生成阻塞原因/下次触发时间）；设置页「她的舞台」顶部新增状态卡，未配置模型、预算用尽、窗口未到、勿扰顺延、冷却中都给出可读原因；真机核对无模型 + 窗口未到、预算 8/8 用尽两种状态 | 已收口 |
| 生成器按 ShowType 开放 cue 子集 | ✅ 已完成（2026-11-30）：新增 `SHOW_TYPE_CUES` 策略（dialogue=走位/镜头，song=+sound/sequence/prop，dance=+sequence/effect，skit=全部），演出谱对声明了 `showType` 的剧本把越界 cue 记 `ignored`；生成器支持 `showType` 请求——LLM 只出主题与台词，动作交给模板渲染，生成场景默认 `gen.show.<type>.*` 且不进桌宠主动播放 | 已收口 |
| 剧场 BGM 实际发声 | ✅ 已完成（2026-11-30）：`sound` cue 经 `allowSound` 放行到 sink，`useScriptBgm` 按 `bgm:*` 映射内置曲目并循环播放；静音/语音 duck/输出设备走 AudioDirector，暂停与退出停声，自动播放拦截等首次手势重试。真机：song 开场请求 `theme-warm.mp3`，`play()` 成功（volume 0.3 / loop） | 已收口 |
| 镜头/灯光导演台 | ✅ 已完成（2026-12-01）：舞台左下角 dev 导演台并列展示脚本声明值与实际生效值（镜头 preset/目标/缩放、灯光 preset/来源），可手动覆盖并一键「跟随脚本」；覆盖期间脚本 cue 只更新声明值、不抢画面，换场/重播自动恢复 | 已收口 |

引擎状态卡真机截图：[engine-status-2026-12-01.png](./assets/engine-status-2026-12-01.png)（未配置模型 + 窗口未到）。

导演台真机截图（`show.skit.sample`）：[stage-director-console-2026-12-01.png](./assets/stage-director-console-2026-12-01.png)（初始：镜头未声明→全景、暖光按类型默认）、[stage-director-console-covered-2026-12-01.png](./assets/stage-director-console-covered-2026-12-01.png)（覆盖特写 x1.28 + 冷光，染色层 `#6b8ce8`）。

## 优先级与顺序

1. **L1 道具**：✅ 已完成（见上），真机截图与预算/许可记录齐备；
2. **L2 降级清单**：先让问题可见，再补内容；
3. **L3 资产**：🟡 三席贴图换色完成（脚本 + 预算/动作门禁全过），版型改造与细节待美术；
4. **L4 内存**：✅ 已完成（见上），打包态实测 + 贴图降载（665→345MB）；
5. **L5**：按版本容量择机，不阻塞 v6.1 主线。
