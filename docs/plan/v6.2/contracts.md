# v6.2 契约与预算冻结（M0）

> 关联：[README](./README.md) · 版本：v6.2.0（规划中）
> 原则：先冻结「相机 rig / 灯光 rig / 性能预算」三份契约，M1–M4 只消费，不在实现里散落数值。

## 1. 相机 rig 契约

`CameraRigView`（[camera-rig.ts](../../../packages/shared/src/schemas/script/performance/stage/camera-rig.ts)）：

| 字段 | 含义 | 区间 |
|---|---|---|
| `distance` | 相对 `fitVrmToCamera` 基准距离（3.0）的倍率 | 0.5–1.0 |
| `fov` | 垂直 FOV（度） | 25–45 |
| `lookLift` | 注视点相对模型高度中心的抬升 | 0–0.3 |
| `lateral` | 横向偏移（相对模型宽度） | -0.2–0.2 |

五档默认值：

| preset | distance | fov | lookLift | lateral |
|---|---|---|---|---|
| wide | 1.00 | 35 | 0 | 0 |
| follow | 0.92 | 35 | 0.03 | 0 |
| medium | 0.84 | 34 | 0.08 | 0 |
| over-shoulder | 0.78 | 33 | 0.10 | 0.12 |
| close | 0.68 | 32 | 0.14 | 0 |

- 切换时长 `CAMERA_RIG_DURATION_MS = 600`，缓动 `easeInOutCubic`；
- 插值只发生在渲染端帧循环，`lerpCameraRig` 保证端点严格等于目标值；
- 不变量：`wide.distance > medium.distance > close.distance`，`close.fov < wide.fov`。

## 2. 灯光 rig 契约

`StageLightingRig`（[lighting.ts](../../../packages/shared/src/schemas/script/performance/stage/lighting.ts)）：

- 每席场景最多 **3 盏动态灯**：半球光 + 主光 + 轮廓光（`STAGE_LIGHTING_MAX_DYNAMIC_LIGHTS`）；
- 不开启阴影；不引入后处理（Bloom/DOF 留到性能评估后再定）；
- 与 CSS 叠色并存：CSS 负责背景氛围，rig 负责角色受光；
- 四档 preset（warm/cool/spot/none）都有完整数值，`spot` 主光最强、`none` 轮廓光为 0。

## 3. 性能预算

| 项 | 预算 | 来源 |
|---|---|---|
| 每席动态灯 | ≤3 | 本契约 |
| 相机重建 | 仅 preset 切换时更新，不在帧循环里改投影矩阵 | 本契约 |
| 全屏画布 | 不新增（保持每席独立 canvas） | v6.0 约束 |
| 三席静置 JS heap | ≤ v6.1 基线（145–155MB） | v6.1 L4 |
| 舞台峰值工作集 | ≤ 1.9GB | v6.1 L4 |
| 贴图 | 继续 `VRM_TEXTURE_MAX_SIZE = 1024` | v6.1 L4 |
| 资产体积 | 三席合计 ≤25MB | `check:assets` |

## 4. 接入点（M1–M4）

| 能力 | 接入位置 |
|---|---|
| 相机 rig 应用 | `apps/web/src/features/avatar/vrm/vrm-fit.ts` 的 `fitVrmToCamera` + `session/vrm-session.ts` 的 camera |
| preset 来源 | `stage/script/director/use-stage-director.ts` 的声明值/覆盖值；设置页偏好作为默认。`wide` 视为「默认机位」，可被偏好替换；`medium/close/over-shoulder/follow` 视为导演明确取景，优先于偏好 |
| 灯光 rig 应用 | `session/vrm-lighting.ts` 的 `createVrmLighting`（半球/主光/轮廓光，不开阴影）+ `setLightingRig`；舞台按 `director.effectiveLighting` 下发 |
| 道具落点 | `stage/props/script-prop-plan.ts` 的 `planPropCue`（消费 `slot/position/pair.base`）+ `VrmPropLayer.syncStage`；manifest 提供 `topY/restY/placeOffset` |
| 跨席共桌 | 场景道具进舞台共享计划，`pickStagePropOwner` 选渲染席位（中槽优先），`localizeStageProps` 换算到该席本地坐标 |
| 双手道具 | prop manifest `hand: left/right/both` + `mountHandProp` 左右手锚点；`poseForHold` 选持物姿势 |
| 设置持久化 | `settings.stagePreferences`（camera/lighting/outfit）+ 设置页「她的舞台」面板（appearance/stage-preference-panel）；刷新保持 |
| 衣橱试点 | `vrm/session/vrm-outfit.ts` 运行时替换服装 albedo；贴图由 `scripts/outfit-recolor.mjs --texture-out` 生成到 `public/vrm/outfits/` |

## 5. M0 验收

- 契约单测：五档参数区间、排序不变量、插值端点；
- 灯光 rig 单测：四档齐全、动态灯预算、追光强度关系；
- `pnpm check` 与 `check:structure` 通过（`stage/` 直接文件 11 ≤ 12）。
