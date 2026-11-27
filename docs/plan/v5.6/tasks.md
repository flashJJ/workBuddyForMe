# v5.6 任务：在身边

> 关联：[选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md)
> 原则：先做无原生依赖的在场基线，再补隐私与首启；v5.7 才上打字增强、MCP 与 OBS。

## 实施进度

- [x] M0 评审与定稿
- [x] M1 在场基线（代码与定向单测）
- [x] M2 隐私门（代码与设置 UI；右键暂停已落地，托盘入口待收口）
- [x] M3 首启 60 秒（代码与首启单测）
- [x] M4 工作态身体化（代码）
- [x] M5 舒适控制（代码与设置 UI）
- [ ] M6 质量收口与发布（`pnpm check` 已通过；E2E/4h 长跑/文档发布待 CI）

## M0 方案与决策

- [x] 评审范围、Non-Goals 与两版拆分
- [x] 确认 D1：v5.6 在场 / v5.7 端点
- [ ] 确认 D2：Tier 2 输入钩子选型与 spike 门槛（v5.7）
- [ ] 确认 D3：复用 computer control channel，不新开端口（v5.7）
- [ ] 确认 D4：OBS token 生命周期与轮换（v5.7）
- [x] 确认 D5：密码框自动识别不进 v5.6
- [x] 确认 D6：设置入口先放 avatar 面板
- [x] 确认 D7：工作态最多新增 3 个行为
- [ ] 确认 D8：MCP 不允许开启 presence（v5.7）
- [x] 确认 D9：首启强制打开一次，用户关闭后不再自动打开
- [ ] 隐私评审清单通过（M2 前）
- [x] 定稿 spec / contracts / tasks

## M1 在场基线

- [ ] shared：`packages/shared/src/pet/presence.ts` 四态/样本/事件/settings 类型与 sanitize
- [ ] shared：`packages/shared/src/pet.ts` 重导出；`WbfmPetBridge` 增 `onPresence` / `reportFirstInteraction`
- [ ] shared：`packages/shared/src/schemas/media/voice.ts` 追加 presence 字段与默认值
- [ ] desktop：`apps/desktop/src/main/pet/pet-activity.ts` 4Hz 采样、60 样本缓冲、锁屏/休眠
- [ ] desktop：`apps/desktop/src/main/pet/pet-presence.ts` 四态、滞回、灵敏度映射
- [ ] desktop：`pet-manager.ts` 接线 sampler/engine，状态变化发 `pet:presence`
- [ ] desktop：`pet-ipc.ts` 增加 `pet:presence` / `pet:presence-config` / `pet:first-interaction`
- [ ] web：`features/pet/stage/use-pet-presence.ts` 订阅 IPC，映射 idle 层行为
- [ ] web：`pet-stage.tsx` 接线；无 bridge 时降级不报错
- [ ] tests：四态、滞回、灵敏度、非法载荷、禁用不创建定时器
- [ ] 验收：5s 鼠标活动 → active；120s → away；禁用 1s 内停采；CPU < 0.3%

## M2 隐私门

- [ ] desktop：`apps/desktop/src/main/pet/pet-privacy.ts` 开关/暂停/锁屏/休眠/勿扰
- [ ] desktop：`PetCompanionSettingsStore` 缓存 presence/privacy 状态
- [ ] desktop：`pet-menu.ts` 增加「陪伴信号」勾选与「隐私模式」入口
- [ ] desktop：`tray/app-tray.ts` 增加「暂停陪伴信号」
- [ ] web：`avatar-section.tsx` 增加陪伴开关、灵敏度、隐私模式、说明文案
- [ ] web：暂停后 1s 内停止表现；锁屏不表演
- [ ] tests：暂停/恢复、锁屏、勿扰、日志无样本
- [ ] 隐私评审：数据流、日志、暂停、锁屏、勿扰、卸载清理六项通过

## M3 首启 60 秒

- [ ] desktop：`index.ts` 顺序改为 server → pet → main window
- [ ] desktop：`createAppPetManager` 的 `getMainWindow` 容忍 null
- [ ] desktop：`pet-first-run.json` 标记文件；首次打开、用户关闭后不再自动重开
- [ ] web：`/pet` 无 preload 时禁用语音/聊天中继，保留本地渲染
- [ ] web：onboarding welcome 增加“它已经在桌面上了，摸摸看”文案
- [ ] tests：干净 userData、无 Key、60s 内可见桌宠并完成首次摸头
- [ ] 回归：onboarding 五步、演示模式、覆盖升级不重复强制打开

## M4 工作态身体化

- [ ] web：`features/pet/stage/use-pet-work-state.ts` 输入 `PetWorkView`，输出行为意图
- [ ] web：`pet-stage.tsx` 接线，气泡保留为补充
- [ ] motion：最多新增 3 个 behavior；优先复用 IDLE/SLEEP/LOOK/WAVE
- [ ] 优先级：剧本 > 语音 > 等待/错误 > 触摸 > presence > 睡眠
- [ ] 审批态点击只 `focusMain(deepLink)`，不自动批准
- [ ] tests：thinking/writing/waiting/error/done 映射；空闲不误报

## M5 舒适控制

- [ ] shared：`petScale` / `petOpacity` / `petQuietMode` 字段与默认值
- [ ] desktop：`pet-window.ts` 按 scale 计算 9:16 尺寸；`setOpacity`
- [ ] desktop：缩放后重新上报 `PetHitProxy`；点击穿透回归
- [ ] web：设置页滑杆/开关；安静模式收敛气泡/字幕/TTS/主动说话
- [ ] tests：重启保持；缩放后命中区正常；Linux opacity no-op
- [ ] 视觉：背景框/木相框随缩放对齐

## M6 质量收口与发布

- [ ] `pnpm check` 全绿
- [ ] 定向单测 + 定向 E2E 全绿
- [ ] 4h 长跑：CPU/内存/帧率无异常
- [ ] 回归：触摸、拖拽、抛掷、坐窗口、右键菜单、聊天中继、语音、剧本、舞台互斥
- [ ] 文档：设置说明、隐私说明、变更记录、发行说明、blog
- [ ] 版本号、tag、只推工蜂（按发布规则）

## v5.7 被看见

> 以下任务在 v5.6 发布后启动；M7 可失败，不阻塞 M8/M9。

### M7 打字增强 spike

- [ ] 评估 `uiohook-napi` / 最小 N-API `SetWindowsHookEx`
- [ ] 打包态加载、4h CPU、Defender、反作弊暂停、卸载残留五项验收
- [ ] 通过则实现 `pet-input-provider.ts`；不通过则文档标注放弃

### M8 Pet MCP

- [ ] shared：`packages/shared/src/schemas/pet-mcp.ts` 7 个工具 schema
- [ ] core：`packages/core/src/pet/channel-client.ts` 复用 computer-channel 发现文件
- [ ] core：`packages/core/src/mcp/server/pet-context.ts` + `pet-tools.ts`
- [ ] desktop：`control-channel.ts` 增 `/pet/status`、`/pet/command`
- [ ] desktop：`control-bootstrap.ts` 注入 `getPetManager`
- [ ] desktop：`pet-manager.ts` 命令面 status/switchModel/playBehavior/setExpression/updateSettings
- [ ] web：`app/api/public/pet/mcp/route.ts` Bearer + 回环 + 限流
- [ ] web：设置页生成/轮换/吊销 token、复制配置
- [ ] tests：401/404/429/`-32602`；7 tools；不能通过 MCP 开启 presence

### M9 OBS 透明源

- [ ] web：`app/pet/obs/page.tsx` 服务端 token 校验 + `PetObsStage`
- [ ] web：OBS 模式不挂命中盒/菜单/气泡/语音/SSE
- [ ] web：`/api/motion-content` query token 复用
- [ ] web：设置页复制 OBS 地址、轮换 token、关闭
- [ ] tests：Alpha 正常；无效 token 403；关闭 404；无敏感 UI

### M10 v5.7 收口

- [ ] 打字行为（仅 M7 通过）
- [ ] `pnpm check`、定向 E2E、4h 长跑
- [ ] 文档、发行说明、blog、tag

## 验收清单（v5.6）

- [ ] 干净 userData、无 Key：60s 内可见桌宠并完成首次摸头
- [ ] 启用 presence 后四态可区分；禁用后 1s 内停采
- [ ] 暂停/锁屏/勿扰不表演；日志无样本
- [ ] 工作态 5 种可区分；审批点击不自动批准
- [ ] 缩放/透明度重启保持；命中区与背景框对齐
- [ ] 性能：CPU p95 < 1%，内存增量 < 10MB，帧率档位不变
- [ ] 零迁移：schema 60；旧库/旧备份无回归

## 测试矩阵

| 层 | 命令/范围 | 覆盖 |
|---|---|---|
| shared | `vitest run packages/shared` | presence 类型/sanitize、settings 默认值、MCP schema |
| desktop | `vitest run apps/desktop` | 状态机、滞回、隐私门、IPC、首启顺序 |
| core | `vitest run packages/core` | PetChannelClient、PetMcpContext |
| web | `vitest run apps/web` | usePetPresence、work state、OBS 页面 |
| E2E | `pnpm test:e2e -- pet` | 首启、暂停、缩放、OBS |
| 长跑 | `pnpm test:longrun` | 4h CPU/内存/帧率 |
