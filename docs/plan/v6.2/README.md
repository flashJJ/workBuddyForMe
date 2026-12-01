# v6.2 方案：舞台表现力二期（演得更真）

> 状态：📝 规划草案（2026-12-01）
> 定位：小版本；渲染与导演能力深化
> 前置：v6.1.0 已发布（表演引擎、每日剧场、动作自然度收口）
> 目标：从「能演完一场」到「演得好看、可控、可配置」——镜头与灯光真正落到渲染层，走位/道具语义补齐，导演偏好可保存。

## 1. 现状与问题

v6.1 已经能做到：剧本驱动三席演出、3D 道具持握/递接、BGM、按 ShowType 生成、动作自然度审计全过。但舞台表现仍有明显断层：

- **镜头只是缩放**：`camera` cue 在舞台侧只改 `sceneZoom`，没有推拉、过肩、跟随的真实构图；dev 导演台只能改缩放，不能预演运镜；
- **灯光只是 CSS 叠色**：`warm / cool / spot / none` 通过一层低透明度染色实现，无法做明暗层次与追光，也没有性能口径；
- **走位/道具语义不完整**：`place` 的落点参数未消费；手持道具只挂右手；三席各自一套渲染场景，跨角色共用桌面需要覆盖注册表；
- **导演偏好不可保存**：dev 导演台只服务调试，观众侧无法选择「偏中景」「暖光一点」；
- **L3 资产仍是占位**：三席只做了贴图换色，版型与细节未升级。

## 2. 一句话目标

同一段剧本，换一套镜头与灯光就能演出电影感；观众能保存自己的观看偏好，且不牺牲帧率与内存预算。

## 3. 功能清单

### P0（本版必做）

| 功能 | 用户故事 | 验收 |
|---|---|---|
| 真实运镜 | 作为观众，我希望 dialogue/skit/song 的镜头切换有推近、过肩与跟随，而不是整屏缩放 | 五档 preset 落到相机（位置/朝向/FOV），切换有 600ms 缓动；导演台可逐档预演 |
| 灯光后处理 | 我希望 song 的追光、dance 的冷光真的打在角色身上 | `warm/cool/spot/none` 由场景灯光或后处理实现，不依赖 DOM 叠色；按 ShowType 默认、cue 覆盖 |
| 走位与 `place` 落点 | 我希望道具能按剧本放在桌面/地面指定位置，而不是只出现在手里 | `place` 消费 `slot / position`；道具落点与桌面几何对齐 |
| 双手道具 | 我希望角色能双手持麦/端盘，而不是所有道具只挂右手 | 道具 manifest 支持 `hand: left/right/both`；持握后手臂意图不反关节 |
| 跨席共桌 | skit 里三席应共享同一张桌子 | 新增舞台覆盖注册表，场景道具按 stage 坐标渲染，不随单席场景漂移 |
| 导演台设置化 | 我希望在设置页选择默认镜头/灯光偏好并保存 | 设置页「她的舞台」新增镜头/灯光偏好；刷新后保持，脚本 cue 仍可覆盖 |

### P1（争取）

- 演出片段录制：舞台一键录制最近 15s（WebM），用于分享与复盘；
- 模板扩展：朗读、双人舞、互动剧各 1 个样例；
- 道具扩展：吉他/书本的持握与使用动画；
- 镜头节流统一：舞台复用 `CameraPlan` 的最短停留与单场上限。

### P2（留白）

- 灯光自定义（色温/强度滑杆）；
- 观众视角切换（正面/侧面/俯视）；
- 多机位切换（不承诺）。

## 4. 架构影响

| 层 | 改动 |
|---|---|
| `packages/shared` | 扩充 `CAMERA_VIEWS`（位置/朝向/FOV/时长）、灯光 preset 渲染参数；不破坏现有字段 |
| `apps/web/features/stage` | 新增相机 rig 与灯光渲染层；舞台/桌宠共享 `CameraPlan`；道具 stage 覆盖注册表 |
| `apps/web/features/avatar` | 道具 manifest 增加手别与落点；持握姿态意图补齐 |
| 设置 | 「她的舞台」新增镜头/灯光偏好，持久化到现有设置存储 |
| 资产 | VRoid 重捏一席试点或衣橱最小版；沿用 `check:assets` / `check:arms` 门禁 |

## 5. 里程碑

| 里程碑 | 内容 | 验收 |
|---|---|---|
| M0 | 契约与预算冻结：相机 rig 参数、灯光渲染口径、性能预算（内存/帧率） | 契约单测；预算写入文档 |
| M1 | 真实运镜：五档 preset 落到舞台，导演台联调 | 三场景截图/录屏；切换无跳变 |
| M2 | 灯光与后处理：四档渲染层，按 ShowType 默认与 cue 覆盖 | 观感对照截图；帧率不回归 |
| M3 | 走位/道具/共桌：`place` 落点、双手道具、共享桌注册表 | skit 真机：放杯、换手、收桌正确 |
| M4 | 设置化与资产试点：镜头/灯光偏好、VRoid 一席或衣橱最小版 | 设置刷新保持；`check:arms` 与资产预算通过 |

## 6. 验收标准

1. 三场景（dialogue/skit/song）关键动作录屏：镜头切换、灯光变化、道具落点均可见且无穿模；
2. 舞台内存不高于 v6.1 基线（三席静置 145–155MB JS heap / 峰值 ≤1.9GB），帧率不回归；
3. `pnpm check`、`pnpm test:unit`、定向 E2E、`check:arms`、`check:assets` 全绿；
4. 设置页偏好刷新后保持，且脚本 cue 仍能覆盖；
5. 夜间 CI（acceptance + mutation）保持全绿。

## 7. 风险与取舍

| 风险 | 对策 |
|---|---|
| 真实运镜/灯光影响低端机性能 | 提供「省电档」降级；预算门禁与 L4 实测对比 |
| 舞台与桌宠两套镜头实现漂移 | 统一 `CameraPlan` 策略层，渲染实现各自适配 |
| 道具落点与桌面几何难对齐 | manifest 声明锚点与坐标系，先做 skit 茶桌单场景验证 |
| VRoid 资产替换影响动作 | 保持骨骼命名/朝向/尺度约定，`check:arms` 作为硬门禁 |
| 设置项膨胀 | 只暴露「默认镜头/灯光」两项，不把导演台全量搬到设置 |

## 8. Non-Goals

- 不做场景编辑器 / 自由摆位 UI；
- 不做多机位直播或云端渲染；
- 不新增依赖（相机与后处理优先用现有 three.js 能力）；
- 不重写剧本引擎与生成器，只扩展镜头/灯光/道具消费侧。

## 9. 进展（2026-12-01）

| 里程碑 | 状态 | 说明 |
|---|---|---|
| M0 | ✅ 完成 | 相机 rig / 灯光 rig / 性能预算冻结于 [contracts.md](./contracts.md)；单测覆盖五档参数与灯光预算 |
| M1 | ✅ 完成 | 相机 rig 接入 `fitVrmToCamera` 与 VRM 会话：五档 preset 落到每席相机（距离/FOV/注视点/横向偏移）；舞台脚本按当前 preset 下发，特写/过肩只作用于目标席，其余退回全景 |
| M2 | ✅ 完成 | 灯光 rig 接入 VRM 场景灯：`createVrmLighting` 固定半球/主光/轮廓光三盏（不投阴影），stage-root 按导演台生效灯光下发；导演台四档切换实时生效，rAF 采样无回归 |
| M3 | ✅ 完成 | `place` 落点（承托件台面/显式 slot/position）、双手道具（manifest `hand` 含 both）、跨席共桌：场景道具收进舞台共享计划，由中槽优先的 VRM 席位单实例渲染；skit 真机放杯/换手/收桌通过 |
| M4 | ✅ 完成 | 设置页「她的舞台」：默认镜头/灯光偏好（脚本 cue 优先）+ 衣橱试点（雪团夜蓝贴图，不复制 VRM）；刷新保持。衣橱只替换 albedo（82KB WebP），内置模型合计 22.38MB / 25MB |
| 收尾 | ✅ 完成 | 镜头偏好真机可见（`wide` = 默认机位）、三场景录屏、生产包三席静置 107.7MB / 233fps、舞台定向 E2E 11 条、设置页 hydration 修复；详见「收尾验收」 |

真机对照（`show.skit.sample`，导演台切换 preset）：

![全景基准](./assets/m1-camera-wide-2026-12-01.png)

![特写](./assets/m1-camera-close-2026-12-01.png)

![过肩](./assets/m1-camera-over-shoulder-2026-12-01.png)

![恢复跟随脚本](./assets/m1-camera-follow-script-2026-12-01.png)

M2 灯光对照（`show.skit.sample`，导演台切换灯光；模型受光随四档变化，同框 CSS 叠色保留）：

![暖光](./assets/m2-lighting-warm-2026-12-01.png)

![冷光](./assets/m2-lighting-cool-2026-12-01.png)

![追光](./assets/m2-lighting-spot-2026-12-01.png)

![无灯光](./assets/m2-lighting-none-2026-12-01.png)

运行时探针（`window.__vrmDebug.vrm.scene.parent`）确认每席场景恒为 3 盏灯、`castShadow=false`，颜色/强度/位置与 `STAGE_LIGHTING_RIGS` 完全一致；rAF 采样 `none` 234fps / `spot` 239fps（headless 上限），灯光切换无帧率回归。

M3 道具时间线（`show.skit.sample`，HUD 同步抓帧）：

![放杯：茶杯落在桌面](./assets/m3-place-cup-closeup-2026-12-01.png)

![换手：对手接杯，桌面清空](./assets/m3-give-cup-2026-12-01.png)

![收桌：桌面道具移除](./assets/m3-hide-table-2026-12-01.png)

共享桌只由中槽优先的 VRM 席位渲染一次（`stage-actor-center` 在场景站位左侧时桌子跟随该席），不再每席各摆一张；`place` 的 y 以承托件 `topY` + 手持件 `restY` 计算，茶杯 GLB 原点在杯底，落点贴面不悬空。

M4 设置化与衣橱试点：

![设置刷新后保持：特写 / 冷光 / 雪团·夜蓝](./assets/m4-settings-persisted-2026-12-01.png)

![舞台应用偏好：冷光生效，剧本镜头 cue 仍优先](./assets/m4-stage-pref-2026-12-01.png)

同一灯光下的服装对照（左默认 / 右夜蓝试点）：

![默认服装](./assets/m4-outfit-default-2026-12-01.png)

![夜蓝服装](./assets/m4-outfit-night-2026-12-01.png)

衣橱只替换服装 albedo 贴图（运行时 `material.map`，切回默认恢复原贴图），不新增 VRM 副本；偏好存 `settings.stagePreferences`，`useStageDirector` 把偏好作为 fallback，场景声明与 camera cue 仍然优先。

### 收尾验收（2026-12-01）

镜头偏好真机可见：模板开场 `t=0` 的 `camera wide` 视为「默认机位」，由观众偏好替换；导演明确取景（`medium/close/over-shoulder/follow`）仍优先于偏好。skit 真机对照（偏好 = 特写 / 冷光）：

![偏好前：全景](./assets/v62-camera-preference-default-2026-12-01.png)

![偏好后：特写](./assets/v62-camera-preference-close-2026-12-01.png)

导演台「生效」标签 `全景 → 特写`、缩放 `x1.00 → x1.28`，无需改剧本。

三场景录屏（生产构建，已裁掉加载段；WebM / VP9 / 960×720）：

- [dialogue：25.8s，镜头中景→特写切换](./assets/videos/v62-dialogue-2026-12-01.webm)
- [skit：28.8s，三席共桌、出桌与茶杯落点](./assets/videos/v62-skit-2026-12-01.webm)
- [song：26.1s，单人追光与运镜](./assets/videos/v62-song-2026-12-01.webm)

三席静置实测（`pnpm build:web` 生产包 + headed Chromium，1280×720 / Intel D3D11）：

- JS heap（`performance.memory`，静置 60s）**107.7MB**，低于 v6.1 基线 145–155MB；
- rAF 3s 采样 **233fps**（vsync 未封顶），与 M2 的 234/239fps 同口径，无回归；
- 3 张 canvas / 3 个 `.vrm` 请求全部 200，无 page error。

定向 E2E（CI 等价：`GITHUB_ACTIONS=true` + 生产构建）：`stage-script-v60`、`stage-v19`、`stage-plan-v220`、`stage-run-v19` 共 **11 条全绿**（4.8m）。

`/settings` 无 hash 深链回归：修复 `SearchSettingsPanel` 用 `isLoading` 判定时与页面并发拉取设置导致的 hydration 不一致（改为按 `settings` 数据判定），复检 0 page error / 0 hydration error，面板 4 个控件正常。

P1（录屏一键分享、模板扩展、道具使用动画、镜头节流统一）与 P2（灯光自定义、观众视角、多机位）未纳入本版，留待下一版评估。

## 10. 待确认

- 镜头实现采用「移动相机」还是「移动场景 + 相机不动」？建议移动相机，便于景深与后处理；
- 灯光是否引入后处理（Bloom/色调映射）还是仅场景灯？建议先场景灯 + 轻量色调映射，Bloom 视性能而定（M2 已按「仅场景灯」落地，未引入后处理）；
- L3 走 VRoid 重捏一席，还是先做「衣橱换装」最小版？建议先衣橱，风险更低（M4 已按衣橱落地：雪团夜蓝贴图试点，VRoid 重捏留待美术）。

## 11. 发布后收尾修复（2026-12-02）

- **安装包泄露与体积**：本地构建序列会把整个 `apps/web` 镜像进 `standalone`，导致 `assets-src`（154MB）、`src`、`scripts`、`.tmp` 与 `.env.local`（含本机 API Key）被打进安装包，体积 310MB 超 300MB 预算。`prepare-server.mjs` 增加裁撤清单与 `.env*` 清理，重打后 **253.6MB**，密钥与源模型均不在包内。
- **单测日期定时炸弹**：`self-routes-v510.test.ts` 写死 12/1，跨天后 `ordinal` 与 `nextDate` 断言失败；改为按「今天」构造纪念日。
- **镜头 FOV 残留**：脚本结束（rig → null）时 `camera.fov` 停在最后一档特写；`fitVrmToCamera` 无 rig 时回到基准 35。
- **共桌道具跟随走位**：共享道具按 owner 当前站位（`script.positions`）换算本地坐标，owner 收到 move cue 时桌/杯不再跟着人平移。
- **衣橱贴图竞态**：贴图异步回调用序号校验，切回默认/换模型后丢弃迟到贴图；同时裁掉旧模型残留的网格还原表项。
- **舞台偏好草稿被刷新覆盖**：设置面板按存储值签名回填，后台 refetch 不再覆盖未保存编辑。
- **桌宠字幕半句/串台**：TTS 首逗号切块会让气泡只显示半句（如「之后每次出场，」）；中继改为同句碎片拼接后再下发、句末才换行，朗读中语音字幕优先于摸头/低语本地短句（B-99/B-100）。
- **角色手部残留扭转**：idle clip 带动手臂时垂臂层让位，手势/反应/预览写下的腕 roll 会永久留在手骨上；新增待机手部补正（只滚腕 roll、恢复自然手型，不改手臂方向），掌心意图改为按骨架隔离（B-101）。
