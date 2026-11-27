# v5.7 任务：被看见

> 顺序：M7 → M8 → M9 → M10（M0 已确认）。每个里程碑完成后跑定向测试与 `pnpm check`，再提交（不推送）。
> 行数门禁：新增文件 ≤300 行；`pet-manager.ts` 只加最小方法，复杂逻辑放子域。

## 实施进度

- [x] M0 决策：顺序 / 钩子 / 拓扑 / token
- [ ] M7 打字增强 spike
- [ ] M8 Pet MCP
- [ ] M9 OBS
- [ ] M10 收口

## M7 打字增强 spike

### 契约与设置

- [x] `packages/shared/src/pet/presence.ts`：`PetActivitySample.keysPerMin/typing`、`PetPresenceSettings.typingEnabled`、`PetPresenceEvent.typing?`、净化函数
- [x] `packages/shared/src/schemas/media/voice/pet.ts`：`petTypingEnabled` + required/defaults
- [x] `packages/shared/src/pet/presence.test.ts`：typing 净化与缺省
- [x] `packages/shared/src/schemas/media/voice/*.test.ts`（如有）：默认值

### 桌面端

- [x] `apps/desktop/src/main/pet/presence/typing.ts`：`PetTypingAggregator`
- [x] `apps/desktop/src/main/pet/presence/typing.test.ts`：窗口/连续段/重置
- [x] `apps/desktop/src/main/pet/presence/native-input.ts`：动态加载 `uiohook-napi`
- [x] `apps/desktop/src/main/pet/presence/activity.ts`：并入 typing 样本
- [x] `apps/desktop/src/main/pet/presence/runtime.ts`：启停条件与事件 typing
- [x] `apps/desktop/src/main/pet/presence/runtime.test.ts`（如已有则补）：暂停/隐私/关闭时停钩
- [x] `apps/desktop/src/main/pet/presence/index.ts`：导出新模块

### 依赖与打包

- [x] `apps/desktop/package.json`：`optionalDependencies.uiohook-napi`
- [x] `apps/desktop/tsup.config.ts`：external 增加 `uiohook-napi`
- [x] `apps/desktop/electron-builder.yml`：`asarUnpack` 增加 `**/node_modules/uiohook-napi/**`（既有 `**/*.node` 已覆盖，未重复添加）
- [x] `apps/desktop/scripts/pet-input-spike.mjs`：加载 + 5s 采样 + CPU
- [x] 打包态加载（安装包 win-unpacked + CDP 验收 A2 通过）
- [ ] 4h CPU / Defender / 反作弊暂停 / 卸载残留（真机人工）

### 渲染层与文案

- [x] `apps/web/src/features/pet/stage/presence/`：上报 `typingEnabled`
- [x] `apps/web/src/features/voice/settings/pet/presence-settings.tsx`：开关 + 禁用态
- [x] `packages/shared/src/i18n/messages/voice.ts` / `voice-en.ts`：文案
- [x] 定向测试：设置开关、上报参数

### 验证

- [x] `pnpm --filter @wbfm/shared test`（488 项）
- [x] `pnpm --filter @wbfm/desktop test`（282 项）
- [x] `node apps/desktop/scripts/pet-input-spike.mjs`（2s 冒烟：加载成功、CPU 0.00%）
- [x] `pnpm check`

## M8 Pet MCP

### 契约与存储

- [x] `packages/shared/src/pet/endpoints.ts`：类型/默认值/净化
- [x] `packages/shared/src/pet/endpoints.test.ts`
- [x] `packages/shared/src/pet/index.ts`：导出（实际经 `pet.ts` barrel）
- [x] `packages/shared/src/schemas/pet-mcp.ts`：`petStatusResponseSchema`、`petCommandRequestSchema`、工具 JSON Schema
- [x] `packages/core/src/pet/endpoints-store.ts`：读写/轮换/token 生成
- [x] `packages/core/src/pet/endpoints-store.test.ts`
- [x] `packages/core/src/pet/channel-client.ts`：status/command

### 桌面端

- [x] `apps/desktop/src/main/computer/control-channel.ts`：`/pet/*` 路由 + 独立授权（路由表拆到 `control/routes.ts`）
- [x] `apps/desktop/src/main/computer/control-channel.test.ts`：404/401/200 三态（新增 `control-channel-pet.test.ts`）
- [x] `apps/desktop/src/main/pet/mcp/pet-channel.ts`：命令白名单
- [x] `apps/desktop/src/main/pet/mcp/pet-audit.ts`：JSONL + 轮转
- [x] `apps/desktop/src/main/pet/mcp/pet-channel.test.ts`：presence 拒绝、关闭时 409
- [x] `apps/desktop/src/main/computer/control-bootstrap.ts`：注入 handlers/授权
- [x] `apps/desktop/src/main/pet/pet-manager.ts`：`showSubtitle` / `sendQuickAction` / `getStatus`

### Core 工具

- [x] `packages/core/src/mcp/server/pet-tools.ts`：7 工具描述与处理器
- [x] `packages/core/src/mcp/server/pet-context.ts`
- [x] `packages/core/src/mcp/server/pet-tools.test.ts`：参数校验/未知工具
- [x] `packages/core/src/mcp/index.ts`：导出

### Web

- [x] `apps/web/src/lib/server/pet/endpoint-auth.ts`：Host/token/限流（子域 barrel `lib/server/pet`）
- [x] `apps/web/src/app/api/pet/mcp/route.ts`
- [x] `apps/web/src/app/api/pet/endpoints/route.ts`
- [x] `apps/web/src/features/voice/settings/pet/pet-endpoint-settings.tsx`（MCP 小节）
- [x] `apps/web/src/features/voice/settings/avatar-section.tsx`：挂载
- [x] i18n：MCP 文案
- [x] 测试：路由 404/401/429、工具列表、命令转发

### 验证

- [x] MCP 冒烟：initialize → tools/list（7）→ 7 次 tools/call（工具/通道/鉴权单测覆盖）
- [x] `pnpm --filter @wbfm/core test`
- [x] `pnpm --filter @wbfm/web test`
- [x] `pnpm check`

## M9 OBS

- [x] `apps/web/next.config.mjs`：`experimental.authInterrupts`
- [x] `apps/web/src/app/forbidden.tsx`：403 文案
- [x] `apps/web/src/app/pet/obs/page.tsx`：服务端校验（`lib/server/pet/obs-access.ts`）
- [x] `apps/web/src/app/pet/obs/layout.tsx`：透明布局
- [x] `apps/web/src/features/pet/obs/pet-obs-stage.tsx`
- [x] 内容快照：`use-motion-content` 读取 URL token（替代独立 hook）
- [x] `apps/web/src/app/api/motion-content/route.ts`：OBS token 分支
- [x] `apps/web/src/features/voice/settings/pet/pet-endpoint-settings.tsx`（OBS 小节）
- [x] i18n：OBS 文案
- [x] 测试：token 403、关闭 404、页面无气泡/菜单/字幕 testid
- [ ] 手工冒烟：OBS 浏览器源 Alpha 正常

### 验证

- [x] `pnpm --filter @wbfm/web test`
- [x] `pnpm check`
- [x] `pnpm --filter @wbfm/web build`（`/pet/obs` 动态路由编译通过）

## 自动化验收方案（CDP / Playwright，2026-11-28）

> 背景：dev 页面切换 10s+，人工点击成本高。改用 Playwright `connectOverCDP` 操控已启动的 dev Electron（`--remote-debugging-port=42338`），按本方案逐步验收并截图留证。
> 原则：不触碰安装版与用户数据；每步失败即停止依赖步骤并记录控制台/DOM；验证脚本放 `scripts/verify/v5.7-acceptance.mjs`。

| 步骤 | 操作 | 通过标准 | 证据 |
|---|---|---|---|
| A0 | 连接 42338，列出主窗与桌宠窗 target | 主窗 `/chat`、桌宠 `/pet` 均可见 | target 列表 |
| A1 | 打开 `/settings`，开启「陪伴信号」与「打字节奏」 | 两个开关落库；桌宠窗收到 presence 配置 | 截图 + `/api/settings` |
| A2 | 聚焦聊天输入框连续输入 5s，停止 5s | 桌宠切到伏案行为后回待机；主进程无 `Invalid time value` | before/after 截图 + dev 日志 |
| A3 | 开启 Pet MCP，复制 token，调用 `initialize`/`tools/list`/7 工具 | 7 个工具名一致；`pet_status/open/say/...` 成功；关闭后 404、错 token 401、关宠 speaking 409 | HTTP 状态 + 响应 JSON |
| A4 | 开启 OBS，打开 `/pet/obs?token=...` | `pet-obs-stage` 存在；无命中盒/气泡/字幕/菜单；错 token 403、关闭 404 | DOM 断言 + 截图 |
| A5 | 触发一次联网搜索的「一键启动」 | SearXNG 容器健康、`format=json` 200；启动后续跑原搜索 | curl + 对话截图 |
| A6 | 汇总 | 输出 PASS/FAIL 清单、截图路径与失败原因 | `test-results/v5.7-acceptance/` |

决策点：若设置项定位不到、开关不持久化、或 OBS 403 与 Next `forbidden()` 实际行为不一致，停止并记录现状后再决定是否改代码。

**执行结果（2026-11-28）**：A0–A5 共 22 项全部 PASS；报告 `test-results/v5.7-acceptance/report.md`，截图同目录。发现并修复：
- 打字节奏只发状态变化事件，渲染层看不到 typing：引擎补同态 typing 边沿事件，桌宠切 `behavior.work-focus`，舞台暴露 `data-typing`。
- 一键启动 SearXNG 卡超时：旧容器挂载目录可能来自另一 userData；部署前校验 `/etc/searxng` 挂载，不匹配则重建。就绪探针改为 `/healthz` + 单引擎 JSON（baidu），避免多引擎超时拖过 5s。

## M10 收口

- [x] `pnpm check` 全绿
- [x] 定向单测全绿
- [x] `docs/plan/v5.7/version-summary.md`
- [x] `docs/roadmap/v5.7.0-release-notes.md`
- [x] `blog/v5.7/`（按 tech-blog-polish 规范，10 篇）
- [x] 更新 `docs/roadmap/README.md`、`docs/plan/README.md`
- [x] 安装包重打（`WorkBuddyForMe-Setup-5.7.0.exe`，SHA256 见发行说明）
- [x] 打包态 CDP 验收 A0–A4（24 项 PASS；A5 隔离环境跳过）
- [ ] 4h 长跑 / Defender / 反作弊 / 卸载残留（真机人工）
