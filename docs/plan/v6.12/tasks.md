# v6.12 任务清单

> 状态：✅ 核心已收口（6.12.0）：席位扩展、客串契约、进退场、严格 actor 映射。
> 客串加载失败降级清单与 AI 生成器完整接入留后续补丁；真机五人构图待桌面端补测。

## M0 席位与身份

- [x] **T0.1** `STAGE_SLOTS` 扩到 6 席（left/center/right/farRight/guest1/guest2）；舞台指令 cast 上限 5。
- [x] **T0.2** 默认站位、朝向、道具落点、会议兜底形象补齐 guest1/guest2。
- [x] **T0.3** `actorSlotStrict`：未知 actor 返回 null，cue 层 fail-closed 并计入 `degraded(actor)`；旧 `actorSlot` 保留给剧场/会议。
- [x] **T0.4** 旧剧本（无 guests、三席）零回归。

## M1 客串契约与生命周期

- [x] **T1.1** `Scene.guests`（≤2）：id/model/name/entranceAt/exitAt/scale；`schemaVersion: 2` 门禁。
- [x] **T1.2** 校验：客串与 cast 的 `guest:<id>` 一一对应、id 唯一、exitAt > entranceAt。
- [x] **T1.3** `buildScriptCast(cast, guests)`：客串占 guest1/guest2，模型/名字来自声明；超出 2 个丢弃。
- [x] **T1.4** 生命周期：入场前隐藏（opacity 0 + from 尺寸）→ 入场渐显 → exitAt/场景结束渐隐；复用 v6.11 缩放通道。
- [x] **T1.5** 客串模型随 cast 预载/就绪等待，入场不二次加载。

## M2 舞台渲染

- [x] **T2.1** `StageActor` 按席位渲染 5 人；隐藏客串 pointer-events 关闭，不挡点击。
- [x] **T2.2** 客串席默认靠两侧、尺寸 0.76，不抢常驻三席构图。
- [x] **T2.3** 台词/表情/动作/道具/scene/scale cue 均经严格 actor 映射。

## M3 预算与降级（部分）

- [x] **T3.1** 客串 ≤2、总演员 ≤5（schema + cast 构建双重限制）。
- [ ] **T3.2** 客串模型加载失败 → 画外音 + 降级清单可见。*（当前表现为模型不出现、台词照念，未单独记降级）*
- [ ] **T3.3** 低配/隐私模式关闭客串。*（留后续）*

## M4 生成器（部分）

- [x] **T4.1** 提示词允许可选 `guests`，约束 model 枚举、cast 引用与时间窗。
- [ ] **T4.2** 原语目录下发可用客串角色卡（按会话形象注册表）。*（留后续）*
- [ ] **T4.3** 生成后校验：客串未登记/模型不存在整条拒绝。*（schema 已拒绝结构错误）*

## M5 验证与收尾

- [x] **T5.1** 单测：席位/客串 cast、严格 actor、客串排期、schema 校验。
- [ ] **T5.2** 真机：3 常驻 + 2 客串同场、入场/退场、打断退场、结束卸载。*（待桌面端补测）*
- [ ] **T5.3** 长跑：客串进出 30 次与显存/几何计数。*（待桌面端补测）*
- [x] **T5.4** 文档：changelog / pitfalls / standards / 发行说明 / roadmap 索引。
- [x] **T5.5** 门禁：`pnpm check`、`pnpm test`、`pnpm sync-version:check` 全绿。

已知边界：桌宠窗忽略 guests（单角色窗口）；客串不参与 `focus` 循环与观众镜头偏好；不含客串角色卡编辑器。
