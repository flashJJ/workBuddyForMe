# v6.8 有张桌子：场景组与课桌

> 状态：✅ 开发完成（M0–M5；真机 presence 触发与舞台三席留 v6.9 联合验收）
> 主题一句话：伏案不该撑着空气——让工作态自带一张桌子，退出时干净收起。
> 前置：v6.7 已交付站立桌边动作组与预览白名单。
> 边界：**先做站立伏案桌**；坐姿办公留后续版本（需要 seat/root 与椅子）。
> 任务：[tasks.md](./tasks.md)

## 1. 版本主题与目标

v6.6 把伏案姿势从「僵尸」改成了「抬头撑桌」，但前面没有桌子，用户第一眼仍然觉得奇怪。现有 `table` 只是给茶杯用的矮桌（`topY 0.26`、位于角色右后方），不是工作桌；`behavior.work-focus` 也没有任何场景道具挂载能力。

目标：

1. **有桌子**：`work-focus` 期间自动出现一张工作桌（桌 + 笔记本 + 纸张 + 杯垫），退出或被打断时收起。
2. **对得上**：桌高、桌深、位置与 v6.7 的手部落点一致，手不穿桌、不悬空。
3. **两套构图**：桌宠窗（270×480，半身桌前）与舞台（全身、可运镜）各一套摆放预设。
4. **可回退**：低配/关闭场景道具时自动回落到「无桌伏案」，不报错、不闪烁。
5. **不抢戏**：剧本/舞台的道具 cue 优先，场景组不覆盖已有道具，也不在场景结束前提前卸载。

成功指标：

| 指标 | 目标 |
|---|---|
| 挂载时延 | 行为进入 600ms 内桌子可见（GLB 首帧已缓存时 ≤100ms） |
| 构图 | 270×480 下桌面不遮脸、不裁手；舞台全身可见 |
| 资产预算 | 新增 GLB 合计 ≤ 150KB、三角面 ≤ 3k；不增加贴图超过 512² |
| 生命周期 | 行为退出/打断/切模型/切场景 100% 收起，无残留、无重复挂载 |
| 回归 | v6.6 真机巡检与 v6.7 动作组无回退 |

## 2. 现状与痛点

| 断点 | 现状 | 影响 |
|---|---|---|
| 没有工作桌 | `table` 是茶几，位置偏右后 | 伏案时前面空着，姿势再对也奇怪 |
| 行为不挂道具 | 行为定义只有 pose/look/morph/root 轨道 | 无法表达「工作态自带桌面」 |
| 道具通道分裂 | hand 走 `attachProp`，stage 走 `showProp/syncStageProps` | 行为层不知道该调哪个，容易只挂一半 |
| 构图未预算 | 桌宠窗 270×480，模型按高度 fit | 桌子一大就裁切或挡脸 |
| 资产靠手写 | 现有 props 由 `generate-props.mjs` 程序化生成 | 新桌子需要同一套原点/尺度约定 |

## 3. 功能清单

### P0（本版必做）

#### P0-1 场景组（SceneSet）契约

- 新增 `apps/web/src/features/avatar/vrm/props/scene-sets.ts`（纯数据）：
  ```ts
  interface SceneSetItem { id: string; x: number; y: number; z: number; rotationY: number; scale: number }
  interface SceneSetSpec { id: string; preset: 'pet' | 'stage'; items: readonly SceneSetItem[] }
  ```
- 复用现有 `StagePropPlacement` 与 `syncStage`，不新增第二套摆放通道。
- `SceneSet` 只引用 manifest 已登记的 `kind:'stage'` 道具，未登记 id 启动即失败（fail-closed）。

#### P0-2 课桌资产组

- `scripts/avatar/generate-props.mjs` 新增：
  - `desk.glb`：桌面 + 四腿 + 前挡板，原点在桌面中心下方地面，`topY` 与 v6.7 手部落点一致；
  - `laptop.glb`：开合笔记本（屏幕可发光材质），原点在底座中心；
  - `papers.glb`：两三张纸 + 一支笔，原点在纸堆底部中心；
  - `desk-mat.glb`（可选）：杯垫/鼠标垫，用于承托茶杯。
- 全部 CC0-1.0、项目自建；写入 `ASSETS-LICENSE.md` 与资产预算检查。
- 桌宠窗使用「半身桌」变体：桌深缩短、前沿靠近相机，避免裁切。

#### P0-3 行为联动挂载

- 行为与场景组映射（web 侧，不污染 motion 纯数据）：
  ```ts
  const BEHAVIOR_SCENES = { 'behavior.work-focus': 'scene.desk-work' };
  ```
- `use-pet-presence` 播行为时同步 `showScene(id)`；行为退出、被剧本打断、切模型、组件卸载时 `hideScene(id)`。
- 新增 `controller.showScene/hideScene`：内部走 `syncStage`，幂等、可并发、加载中可取消。
- 剧本/舞台已有同名道具时让位：场景组只补缺，不移动、不卸载别人挂的道具。

#### P0-4 构图与降级

- 桌宠窗预设：桌面在角色前方、略低于胸口，角色保持上半身可见；桌面不高于下巴。
- 舞台预设：桌子在角色前侧 45°，配合现有镜头不遮挡三人席。
- 降级开关：`settings.petScenePropsEnabled`（默认开）；关闭或资产加载失败时走「无桌伏案」，只记录一次 warn。
- 低配模式（现有性能档）下不加载 laptop/papers，只保留 desk。

### P1（争取）

- 坐姿工作 spike：`setSeat('desk')` + `pose.sit-desk` + 椅子资产，仅 dev 预览，不进行为默认。
- 桌面小物随工作阶段变化（写：纸笔；读：书；思考：杯）。
- 场景组淡入淡出（透明度/缩放），避免硬切。

### P2（留白）

- 用户自由摆放桌面（拖拽/旋转/记忆位置）；
- 多套家具主题（木质/极简/二次元）；
- 物理碰撞与遮挡检测。

## 4. 架构影响

| 包/层 | 改动 |
|---|---|
| `apps/web` | `scene-sets.ts`、`VrmController.showScene/hideScene`、presence 行为映射、动效菜单/设置开关 |
| `apps/web/public/props` | 新增 desk/laptop/papers GLB |
| `scripts/avatar` | `generate-props.mjs` 新增生成器与预算断言 |
| `packages/shared` | 新增设置项 schema（`petScenePropsEnabled`），无数据库迁移 |
| `packages/motion` | 不改；行为仍是纯数据 |
| 数据库/备份 | 无迁移；设置存现有 settings |

## 5. 里程碑拆分

| 里程碑 | 内容 | 验收 |
|---|---|---|
| M0 | SceneSet 契约 + 失败语义 + 单测 | 未登记 id 启动失败；空场景组无副作用 |
| M1 | desk/laptop/papers 资产与预算 | 三模型下桌面高度对齐手部落点；GLB 预算通过 |
| M2 | `showScene/hideScene` 与生命周期 | 行为进出/打断/切模型/卸载 100% 收起 |
| M3 | pet/stage 两套预设与构图 | 270×480 不遮脸不裁手；舞台三席不遮挡 |
| M4 | 降级开关与低配模式 | 关闭/加载失败回落无桌伏案，无报错 |
| M5 | 验收、巡检增量、文档与发行说明 | 门禁全绿；真机矩阵 PASS |

## 6. 风险与取舍

| 风险 | 对策 |
|---|---|
| 桌子挡住角色下半身 | 半身桌 + 桌面低于下巴；舞台预设另算 |
| GLB 加载慢导致「先空后桌」 | 行为进入前预取；首帧未到不阻塞姿势，桌面淡入 |
| 与剧本道具 cue 冲突 | 场景组只补缺；cue 优先；同 id 不重复挂载 |
| 桌子与手穿模 | 桌高由 v6.7 手部落点反推；留 2cm 安全间隙 |
| 资产风格不统一 | 沿用现有程序化低模材质与配色；不做写实 PBR |
| 用户不喜欢常驻家具 | 行为联动、默认只在工作态出现；提供总开关 |

## 7. Non-Goals（本版明确不做）

- 不做坐姿办公（椅子 + seat 锚点）作为默认行为；
- 不做家具自由摆放编辑器；
- 不引入外部 GLB/贴图；
- 不做物理碰撞、阴影级联与写实渲染；
- 不改剧本 schema（P1 只加可选设置，不加 cue 类型）。

## 8. 验收与测试

- 单测：SceneSet 校验、show/hide 幂等与取消、行为映射、降级路径；
- 资产：GLB 体积/三角面/贴图预算、原点与 `topY` 断言；
- 真机：`/pet` 工作态出现/收起、打断、切模型；`/stage` 三席一轮；
- 性能：工作态 60 秒内存/帧率不劣化超过 5%；
- 门禁：`pnpm check`、`pnpm test`、资产预算脚本。

## 9. 依赖与顺序

- 强依赖 v6.7 的桌边手部落点；桌高与桌深必须先有动作数据再定。
- v6.9 会把场景组接到剧本、舞台与 E2E，本版只保证 pet 主链路可用。
