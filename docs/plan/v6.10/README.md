# v6.10 家当齐了：道具扩容与场景组多实例

> 状态：✅ 已发布 6.10.0（2026-12-03，tag `v6.10.0` 本地创建、未推送）
> 主题一句话：先让「演什么有什么」——舞台和桌宠缺的不是动作，是能摆出来的家当。
> 前置：v6.9.2（行为驱动场景、场景组分槽）已发布。
> 边界：本版只扩资产与摆放能力，不做动态缩放、不做临时角色（v6.11 / v6.12）。
> 任务：[tasks.md](./tasks.md) ｜ 发行说明：[v6.10.0](../roadmap/v6.10.0-release-notes.md)

## 1. 版本主题与目标

v6.7 补了桌边动作，v6.8 给了第一张桌子，v6.9 把场景组接进剧本与 presence。但道具总量只有 15 个（8 手持 + 7 场景），场景组只有 1 套（`scene.desk-work`），而且舞台脚本根本不认 `scene` cue。剧本能写「她在桌边打字」，写不出「她把信递给他」「客厅沙发上摊着毯子」「会议室白板写着字」。

目标：

1. **道具够用**：新增 ≥13 个道具（6 手持 + 7 场景），总量 15 → 28。
2. **摆得成组**：场景组 1 → 4 套（工作桌 / 书房 / 客厅 / 会议室），且允许同一道具出现多件。
3. **舞台能摆**：剧本 `scene` cue 在舞台接线，按演员席位锚点落家具；桌宠行为绑定保持不变。
4. **可扩展**：新增道具走「生成器工厂 + manifest + 许可」三步，不改运行时；为 v6.13 内容包化铺路。

成功指标：

| 指标 | 目标 |
|---|---|
| 道具数量 | ≥28（新增 13） |
| 资产体积 | 单件 ≤80 KB，新增总量 ≤500 KB，无贴图 |
| 场景组 | ≥4 套，每套 pet / stage 双预设 |
| 多实例 | 同一场景组可放 ≥2 件同 id 道具（如两把椅子） |
| 舞台 scene cue | 指定 actor 时家具落在该演员锚点，未指定落默认主角 |
| 回归 | v6.9.2 行为驱动场景、长跑 60 轮 0 残留 |
| 门禁 | `pnpm check`、`pnpm test` 全绿 |

## 2. 现状与痛点

| 断点 | 现状 | 影响 |
|---|---|---|
| 道具少 | 15 个，且茶杯/碗/书是早期占位造型 | 剧本母题集中在喝茶/看书，AI 生成重复 |
| 场景组少 | 只有 `scene.desk-work` | 换场景只能靠背景图，3D 层没有家 |
| 同 id 去重 | 落点表按 prop id 做 key | 两把椅子、两盏灯放不出来 |
| 舞台不认 scene cue | `use-stage-script` 没有 `scene` 分支 | 舞台剧本挂不上家具 |
| 舞台场景组按世界原点 | v6.9 已知限制 | 多席共用一张桌会叠在原点 |
| 内容包只覆盖手持道具 | prop-pack 可扩展 manifest，但 scene sets 不可 | 自扩展停在资产层 |

## 3. 功能清单

### P0（本版必做）

#### P0-1 资产产线扩展

- `scripts/avatar/generate-props.mjs` 新增 13 个工厂函数，统一圆角/段数，控制三角面；
- manifest 补齐 `topY / restY / placeOffset / rotationY / scale`，场景道具标注台面高度；
- `ASSETS-LICENSE.md` 逐项登记（自建 CC0-1.0）；`pnpm check:assets` 覆盖体积与清单；
- 生成后跑 `pnpm props:build`，产物进 `apps/web/public/props/`。

#### P0-2 新增道具（13）

| id | 类型 | 用途 | 关键规格 |
|---|---|---|---|
| `mug` | hand | 日常喝水（区别于带水柱的 teacup） | 直筒 0.09m，复用 `pose.hold-cup` |
| `bottle` | hand | 水瓶/运动水壶 | 0.24m，新增 `pose.hold-bottle` |
| `umbrella` | hand | 收起的伞 | 0.55m，新增 `pose.hold-umbrella` |
| `fan` | hand | 折扇 | 0.28m，新增 `pose.hold-fan` |
| `notebook` | hand | 记事本 | 0.2m，复用书本握持，`contact` 单独调 |
| `letter` | hand | 信件/请柬 | 0.16m，新增 `pose.hold-paper` |
| `chair` | stage | 座椅 | 座高 0.45m，`topY=0.45` |
| `sofa` | stage | 双人沙发 | 1.5×0.8m，座高 0.42m |
| `bookshelf` | stage | 书架 | 0.9×0.3×1.8m |
| `whiteboard` | stage | 白板（带架） | 1.2×1.5m |
| `plant` | stage | 绿植盆栽 | 0.35×0.9m |
| `rug` | stage | 地毯 | 1.8×1.2×0.01m |
| `projector-screen` | stage | 投影幕 | 1.6×1.2m，可挂后景 |

#### P0-3 场景组多实例

- `SceneSetItem` 增加 `key?`（实例键，缺省 = 道具 id）与 `seat?: 'left' | 'center' | 'right'`（舞台按席）；
- `StagePropPlacement` 增加 `prop`（资产 id）与 `key`（实例键），道具层按 key 落表，资产仍按 prop 查 manifest；
- 旧场景组数据缺省 `key=id`、`prop=id`，行为不变；
- `validateSceneSet` 增加：key 唯一、prop 已登记、seat 合法。

#### P0-4 新增场景组（3）

| 场景组 | 内容 | 用途 |
|---|---|---|
| `scene.study-room` | desk + chair + bookshelf + lamp + papers | 书房/工作 |
| `scene.living-room` | sofa + rug + plant + table | 客厅/闲聊 |
| `scene.meeting-room` | table + whiteboard + chair×2 + projector-screen | 会议/多人 |

每套提供 `pet` / `stage` 双预设；`scene.desk-work` 保留并复用 `chair`（可选）。

#### P0-5 舞台接线与按席锚点

- `use-stage-script` 增加 `scene` cue 分支：`actorSlot(cast, cue.actor)` → 该演员控制器的 `syncStageScene('script', placements)`；
- 舞台预设落点按演员站位换算：以席位中心为原点做米制偏移（复用 `STAGE_METERS_PER_RATIO`），不再固定世界原点；
- 共享道具（`sharedProps`）与按席场景组共存：共享计划仍只在 owner 席渲染，场景组按演员各自挂；
- 未登记场景组 / 未知 actor：fail-closed，进降级清单（不静默）。

#### P0-6 验收

- 真机：4 套场景组 × 桌宠/舞台；同组两把椅子；剧本 `scene` cue 指向 `left` / `center` 分别落位；
- 长跑：整组挂载/收起 60 轮，GPU 资源计数首尾一致；
- 单测：实例键、重复 id、按席落点、旧数据兼容、舞台 scene cue 降级；
- 文档：changelog / pitfalls / standards / 发行说明。

### P1（争取）

- 道具内容包示例：一个 `prop-pack` 目录（manifest JSON + GLB）验证外部资产接入；
- 道具自身动画扩展：伞开合、折扇展开、白板擦写（仅示意，不追求物理正确）；
- 场景组编辑器只读预览（dev 面板列出组内 key / 落点）。

### P2（留白）

- 家具碰撞与占位约束（人不能穿过沙发）；
- 椅子与 `setSeat('desk')` 联动（坐姿工作）；
- 家具随演员缩放（依赖 v6.11）。

## 4. 架构影响

| 包/层 | 改动 |
|---|---|
| `scripts/avatar/generate-props.mjs` | +13 工厂，体积控制 |
| `assets/web/public/props` | +13 GLB |
| `prop-manifest.ts` | +13 条；`StagePropPlacement` 增 `prop/key` |
| `scene-sets.ts` | `SceneSetItem` 增 `key/seat`；+3 组 |
| `vrm-prop-layer.ts` | 落点表改按实例键，资产按 prop 查表 |
| `stage/script/use-stage-script.ts` | `scene` cue 分支 + 降级记录 |
| `stage/props/*` | 按席落点换算 |
| `packages/shared` | 剧本校验的 scenes 原语随注册表 |
| 数据库/备份 | 无迁移 |

## 5. 里程碑拆分

| 里程碑 | 内容 | 验收 |
|---|---|---|
| M0 | 实例键契约、manifest 字段、校验与旧数据兼容 | 旧场景组零回归；key 冲突被拒 |
| M1 | 7 个场景道具 + 资产/许可/体积门禁 | `check:assets` 通过，单件 ≤80 KB |
| M2 | 6 个手持道具 + 4 个新 grip/pose + golden | 持物朝向/握点审计通过 |
| M3 | 3 套场景组 + 双预设 + 行为映射评估 | 桌宠/舞台构图不裁切 |
| M4 | 舞台 scene cue + 按席锚点 + 降级清单 | 指定 actor 落位正确，未知 actor 可见降级 |
| M5 | 真机矩阵、长跑、文档与发行说明 | 指标达标、门禁全绿 |

## 6. 风险与取舍

| 风险 | 对策 |
|---|---|
| 13 个 GLB 体积膨胀 | 程序化低模、无贴图、圆角段数 1–2；总量 ≤500 KB |
| 实例键改造影响旧剧本 | 缺省 key=prop；旧数据/快照逐条回归 |
| 舞台家具与共享道具打架 | 共享计划只服务 owner 席；按席场景组走各自控制器分槽，互不整表替换 |
| 新握持手型导致 golden 抖动 | 只新增姿势，不改旧姿势执行器；golden 仅新增 |
| 舞台按席落点与 move 冲突 | 家具落点只在场景组 show 时计算，move 后需重新 sync（M4 处理） |

## 7. Non-Goals（本版明确不做）

- 不做剧本驱动的角色缩放（v6.11）；
- 不做临时角色/客串（v6.12）；
- 不做家具物理与碰撞；
- 不做坐姿工作正式化；
- 不改数据库 schema、不改备份格式。

## 8. 验收与测试

- 单测：`scene-sets.test`（实例键/seat/校验）、`vrm-prop-layer.test`（实例键挂载/回收）、`script-prop.test`、`stage script` 的 scene cue 降级；
- 真机：4 组场景 × 2 舞台 × 桌宠；双椅；按席落位；
- 长跑：60 轮挂载/收起 + 资源计数；
- 门禁：`pnpm check`、`pnpm test`、`pnpm sync-version:check`；
- 文档：`changelog.md`、`pitfalls.md`、`standards.md`、`v6.10.0-release-notes.md`。

## 9. 依赖与顺序

- 依赖 v6.9.2 的分槽与行为绑定（场景组所有权已稳定）；
- 舞台按席锚点必须在实例键之后做，否则多件家具无法按席区分；
- 手持道具的 grip 只新增，不修改 v6.6 已验收的 grip。
