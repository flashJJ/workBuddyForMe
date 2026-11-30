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

**现状**：🟡 资产侧待美术（2026-11-30 复核）。三席 VRM 的服装网格与贴图均随包分发，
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

**验收**：本轮记录审计结论与正面截图；替换美术后补正面/侧面/背面截图。

## L4 打包态内存复核

**现状**：dev 三席舞台内存峰值约 873MB（Chrome 报「内存用量高」），曾丢失一次标签页；v6.1 已移除全 VRM 舞台多余的全屏 Live2D 画布（canvas 3→2，JS heap 307→273MB），但纹理/GPU 内存仍高。

**目标**：

- 在 `next build` + `next start`（或桌面打包）复测三席舞台 5 分钟内存曲线；
- 给出纹理/几何/程序预算与降载策略（省电档、纹理上限、按需加载）；
- 内存不随场景切换次数线性增长。

**验收**：打包态记录峰值与曲线；超过预算时有明确降载开关；无标签页崩溃。

## L5 v6.0 其他遗留

| 项 | 现状 | 处理 |
|---|---|---|
| T5.0c 设置页逐状态引擎 UI | 说明文案已有，未配置模型/预算用尽/已排期没有逐状态面板 | v6.1 设置页补状态卡与禁用原因 |
| 生成器按 ShowType 开放 cue 子集 | 生成器仍只产出 v1 cue 白名单 | 按 `showType` 开放 `move/camera/sequence/prop` 子集，附降级测试 |
| 剧场 BGM 实际发声 | song 模板有 `sound` cue，舞台未接 BGM 播放 | 复用音乐播放器，音量/静音/自动播放限制 |
| 镜头/灯光导演台 | 已有预设与限制，无手动调试面板 | 可选：dev 调试面板暴露当前 preset/lighting |

## 优先级与顺序

1. **L1 道具**：✅ 已完成（见上），真机截图与预算/许可记录齐备；
2. **L2 降级清单**：先让问题可见，再补内容；
3. **L3 资产**：🟡 已复核——无资源缺失，剩美术完成度；占位资产标注完成，待替换模型；
4. **L4 内存**：在打包态复测后决定是否加降载；
5. **L5**：按版本容量择机，不阻塞 v6.1 主线。
