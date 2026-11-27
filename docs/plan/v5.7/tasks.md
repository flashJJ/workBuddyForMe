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
- [ ] 人工清单：打包态加载 / 4h CPU / Defender / 反作弊暂停 / 卸载残留（结果写 README 进度）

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

- [ ] `packages/shared/src/pet/endpoints.ts`：类型/默认值/净化/token
- [ ] `packages/shared/src/pet/endpoints.test.ts`
- [ ] `packages/shared/src/pet/index.ts`：导出
- [ ] `packages/shared/src/schemas/pet-mcp.ts`：`petStatusResponseSchema`、`petCommandRequestSchema`、工具 JSON Schema
- [ ] `packages/core/src/pet/endpoints-store.ts`：读写/轮换
- [ ] `packages/core/src/pet/endpoints-store.test.ts`
- [ ] `packages/core/src/pet/channel-client.ts`：status/command

### 桌面端

- [ ] `apps/desktop/src/main/computer/control-channel.ts`：`/pet/*` 路由 + 独立授权
- [ ] `apps/desktop/src/main/computer/control-channel.test.ts`：404/401/200 三态
- [ ] `apps/desktop/src/main/pet/mcp/pet-channel.ts`：命令白名单
- [ ] `apps/desktop/src/main/pet/mcp/pet-audit.ts`：JSONL + 轮转
- [ ] `apps/desktop/src/main/pet/mcp/pet-channel.test.ts`：presence 拒绝、关闭时 409
- [ ] `apps/desktop/src/main/computer/control-bootstrap.ts`：注入 handlers/授权
- [ ] `apps/desktop/src/main/pet/pet-manager.ts`：`showSubtitle` / `sendQuickAction` / `getStatus`

### Core 工具

- [ ] `packages/core/src/mcp/server/pet-tools.ts`：7 工具描述与处理器
- [ ] `packages/core/src/mcp/server/pet-context.ts`
- [ ] `packages/core/src/mcp/server/pet-tools.test.ts`：参数校验/未知工具
- [ ] `packages/core/src/mcp/index.ts`：导出

### Web

- [ ] `apps/web/src/lib/server/pet-endpoint-auth.ts`：Host/token/限流
- [ ] `apps/web/src/app/api/pet/mcp/route.ts`
- [ ] `apps/web/src/app/api/pet/endpoints/route.ts`
- [ ] `apps/web/src/features/voice/settings/pet/pet-endpoint-settings.tsx`（MCP 小节）
- [ ] `apps/web/src/features/voice/settings/avatar-section.tsx`：挂载
- [ ] i18n：MCP 文案
- [ ] 测试：路由 404/401/429、工具列表、命令转发

### 验证

- [ ] MCP 冒烟：initialize → tools/list（7）→ 7 次 tools/call
- [ ] `pnpm --filter @wbfm/core test`
- [ ] `pnpm --filter @wbfm/web test`
- [ ] `pnpm check`

## M9 OBS

- [ ] `apps/web/next.config.mjs`：`experimental.authInterrupts`
- [ ] `apps/web/src/app/forbidden.tsx`：403 文案
- [ ] `apps/web/src/app/pet/obs/page.tsx`：服务端校验
- [ ] `apps/web/src/app/pet/obs/layout.tsx`：透明布局
- [ ] `apps/web/src/features/pet/obs/pet-obs-stage.tsx`
- [ ] `apps/web/src/features/pet/obs/use-obs-motion-content.ts`
- [ ] `apps/web/src/app/api/motion-content/route.ts`：OBS token 分支
- [ ] `apps/web/src/features/voice/settings/pet/pet-endpoint-settings.tsx`（OBS 小节）
- [ ] i18n：OBS 文案
- [ ] 测试：token 403、关闭 404、页面无气泡/菜单/字幕 testid
- [ ] 手工冒烟：OBS 浏览器源 Alpha 正常

### 验证

- [ ] `pnpm --filter @wbfm/web test`
- [ ] `pnpm check`

## M10 收口

- [ ] `pnpm check` 全绿
- [ ] 定向单测全绿
- [ ] `docs/plan/v5.7/version-summary.md`
- [ ] `docs/roadmap/v5.7.0-release-notes.md`
- [ ] `blog/v5.7/`（按 tech-blog-polish 规范）
- [ ] 更新 `docs/roadmap/README.md`、`docs/plan/README.md`
- [ ] 4h 长跑 / 安装包（留给发布步骤）
