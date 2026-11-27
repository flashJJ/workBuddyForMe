# v5.7 规格：被看见

> 决策见 [README](./README.md)；字段与路由见 [契约](./contracts.md)；任务见 [tasks](./tasks.md)。
> 基线：v5.6 代码完成，`LATEST_SCHEMA_VERSION = 60`。本版**零迁移**。

## 1. 总体原则

1. **默认关闭**：键入增强、Pet MCP、OBS 三个入口都必须显式开启。
2. **单一凭证文件**：MCP 与 OBS 的开关/token 都落数据根 `pet-endpoints.json`（0600、原子写），桌面端与 Web 端共读，不新增数据库表。
3. **能力白名单**：MCP 只能开关桌宠、说话、播动作、调舒适参数、换模型；不能改 presence、隐私、键入开关，不能触发自动批准。
4. **失败降级**：原生钩子加载失败、token 文件缺失/损坏、控制通道不可用，一律降级为「能力不可用」，不阻断主流程。
5. **只读隔离**：OBS 页不引入 pet bridge、SSE、语音、菜单、命中盒。

## 2. S7 打字增强

### 2.1 设置

`packages/shared/src/schemas/media/voice/pet.ts` 增加：

- `petTypingEnabled: z.boolean().optional()`，默认 `false`；
- `PET_VOICE_SETTINGS_REQUIRED` / `PET_VOICE_SETTINGS_DEFAULTS` 同步增加；
- 仅在 `petPresenceEnabled === true` 时生效；设置页在 presence 关闭时禁用该开关。

`packages/shared/src/pet/presence.ts`：

- `PetPresenceSettings` 增加 `typingEnabled: boolean`；
- `sanitizePetPresenceSettings` 缺省补 `typingEnabled: false`，非布尔值按 false；
- `PetActivitySample` 增加 `keysPerMin: number`、`typing: boolean`；
- `PetPresenceEvent` 增加可选 `typing?: boolean`；
- `sanitizePetPresenceEvent` 对 `typing` 做布尔净化。

### 2.2 桌面端

新增 `apps/desktop/src/main/pet/presence/typing.ts`：

- `PetTypingAggregator`：
  - `recordKey(at: number)`：写入 60s 滑动窗口，最多 600 条；
  - `snapshot(at: number): { keysPerMin: number; typing: boolean }`：`keysPerMin = 窗口内按键数`，`typing = 最近一次按键在 3s 内`；
  - `reset()`。
- 纯函数、无 Electron 依赖，单测覆盖窗口边界与连续段。

新增 `apps/desktop/src/main/pet/presence/native-input.ts`：

- `loadPetNativeInput(): PetNativeInput | null`：
  - 动态 `require('uiohook-napi')`，任何异常返回 null 并只 `console.error` 一次；
  - `start(onKey: () => void)` 订阅 `keydown`，**不读取 keycode/键值**；`stop()` 移除监听；
  - `isAvailable()`。
- 模块级缓存加载结果，避免重复 require。

修改 `apps/desktop/src/main/pet/presence/activity.ts`：

- `PetActivityDeps` 增加 `getTyping?: () => { keysPerMin: number; typing: boolean }`；
- 每次 tick 把结果并入样本，缺省 `{ keysPerMin: 0, typing: false }`。

修改 `apps/desktop/src/main/pet/presence/runtime.ts`：

- 持有 `PetTypingAggregator` 与 `nativeInput`；
- 启动条件：`presenceSettings.enabled && presenceSettings.typingEnabled && privacyMode === 'off' && !paused && isOpen()`；
- 停止条件：上述任一不满足、`reset()`、关窗；
- keydown 只调用 `aggregator.recordKey(now())`；
- `onActivitySample` 把 `typing` 写入事件（`state` 不变）；
- 设置变更（`reportPresenceConfig`）时按新开关启停。

修改 `apps/desktop/src/main/pet/pet-manager.ts`：

- 仅透传 `typingEnabled`（已在 `PetPresenceSettings` 内，无需新方法）。

### 2.3 渲染层

- `apps/web/src/features/pet/stage/presence/` 中上报 presence 配置的 hook 增加 `typingEnabled`（来自 `settings.petTypingEnabled`）；
- `apps/web/src/features/voice/settings/pet/presence-settings.tsx` 增加开关：
  - `data-testid="pet-typing-enabled"`；
  - `disabled={settings.petPresenceEnabled !== true}`；
  - 文案说明「只统计按键次数与连续输入，不读取内容」；
- i18n：`packages/shared/src/i18n/messages/voice.ts` / `voice-en.ts` 增加对应 key。

### 2.4 Spike 脚本与打包

- `apps/desktop/package.json`：`optionalDependencies.uiohook-napi = "1.5.5"`；
- `apps/desktop/tsup.config.ts`：`external` 增加 `uiohook-napi`；
- `apps/desktop/electron-builder.yml`：`asarUnpack` 增加 `**/node_modules/uiohook-napi/**`（若已有 asarUnpack 列表则追加）；
- 新增 `apps/desktop/scripts/pet-input-spike.mjs`：
  - 打印 `require('uiohook-napi')` 是否成功、`process.versions`、平台/架构；
  - 成功则启动钩子 5s，打印 keydown 计数与 `process.cpuUsage()` 差值，退出码 0；
  - 失败打印原因并退出码 1。
- 人工验收清单（写入 M7 记录）：打包态加载、4h CPU、Defender、反作弊暂停、卸载残留。

## 3. S8 Pet MCP

### 3.1 凭证文件

新增 `packages/shared/src/pet/endpoints.ts`：

- `PET_ENDPOINTS_FILE = 'pet-endpoints.json'`；
- `PET_ENDPOINT_TOKEN_BYTES = 24`；
- 类型与净化：
  - `PetEndpointToken { enabled: boolean; token: string }`；
  - `PetEndpointsState { version: 1; updatedAt: string; mcp: PetEndpointToken; obs: PetEndpointToken & { modelId?: string } }`；
  - `createDefaultPetEndpoints()`：两项 disabled、token 空；
  - `sanitizePetEndpointsState(input)`：未知/损坏回落默认值；
  - `createPetEndpointToken()`：`randomBytes(24).toString('hex')`（放 core，shared 不引入 node:crypto）。
- 由 `packages/shared/src/pet/index.ts` 导出。

新增 `packages/core/src/pet/endpoints-store.ts`：

- `readPetEndpoints(filePath?)`：默认 `resolveDataPath(PET_ENDPOINTS_FILE)`，失败返回默认值；
- `writePetEndpoints(state, filePath?)`：`mkdir -p`、写临时文件后 `rename`，mode 0600；
- `rotatePetEndpoint(state, 'mcp' | 'obs')`：生成新 token，保持 enabled。

### 3.2 桌面端控制通道

修改 `apps/desktop/src/main/computer/control-channel.ts`：

- `ComputerChannelHandlers` 增加可选 `petStatus?(): Promise<PetStatusResponse>`、`petCommand?(args: PetCommandRequest): Promise<PetCommandResponse>`；
- `startComputerChannel(options)` 增加 `pet?: { authenticate(req: http.IncomingMessage): boolean; enabled(): boolean }`；
- 路由分发前：`/pet/*` 先查 `enabled()`，false → 404；再查 `pet.authenticate`，false → 401；其他路由仍用原 token；
- 新增 ROUTES：`/pet/status`、`/pet/command`（schema 来自 `@wbfm/shared/schemas`）。

新增 `apps/desktop/src/main/pet/mcp/pet-channel.ts`：

- `createPetChannelHandlers({ getManager, readEndpoints })`：
  - `petStatus`：`{ open, modelId, presenceEnabled, presencePaused }`；
  - `petCommand`：按 `action` 白名单执行：
    - `open` → `manager.open(modelId?)`；
    - `close` → `manager.close('user')`；
    - `say` → `manager.showSubtitle(text)`（新增，限 120 字）；
    - `play` → `manager.sendQuickAction(quickAction)`（新增，白名单 `PET_QUICK_ACTIONS`）；
    - `comfort` → `manager.reportComfort({ scale, opacity, quiet })`；
    - `model` → `manager.open(modelId)`（原位换模型）；
  - 任何 presence/privacy/typing 字段 → 422 `presence_not_allowed`；
  - 每次调用写审计。
- `authenticate` 由 `readEndpoints()` 读 `mcp.enabled/token`，1s 缓存；Bearer 必须精确匹配。

新增 `apps/desktop/src/main/pet/mcp/pet-audit.ts`：

- `appendPetAudit(entry)`：`<dataRoot>/logs/pet-mcp.jsonl`，字段 `{ at, tool, ok, durationMs }`，不含参数；
- 超过 512KB 轮转为 `pet-mcp.jsonl.1`（覆盖旧文件）。

修改 `apps/desktop/src/main/computer/control-bootstrap.ts`：

- 注入 pet handlers 与授权回调（默认从数据根读 `pet-endpoints.json`）。

修改 `apps/desktop/src/main/pet/pet-manager.ts`（新增小方法）：

- `showSubtitle(text)`：净化/限长后 `webContents.send(PERFORMANCE_CHANNEL, { kind:'subtitle', text })`；
- `sendQuickAction(action)`：白名单后 `webContents.send(QUICK_ACTION_CHANNEL, action)`；
- `getStatus()`：返回 open/modelId/presence 状态。

### 3.3 Core 与 Web MCP

新增 `packages/core/src/pet/channel-client.ts`：

- `createPetChannelClient({ infoPath?, endpointsPath?, fetchImpl?, timeoutMs? })`；
- `getToken()`：读 endpoints，`mcp.enabled` 且有 token 才返回；
- `status()`、`command(payload)`：POST 到 computer-channel `url`，Bearer 用 pet token；
- 错误统一 `ChannelUnavailableError`。

新增 `packages/core/src/mcp/server/pet-tools.ts`：

- `PET_MCP_TOOLS: McpToolDescriptor[]`（7 个，inputSchema 用 JSON Schema）；
- `createPetToolHandlers(client)`：逐工具校验参数并调用 client，返回 `McpCallResult` 文本 JSON；
- 工具名与参数见 [contracts](./contracts.md)。

新增 `packages/core/src/mcp/server/pet-context.ts`：

- `createPetMcpContext({ client })` 返回 `McpServerContext`：
  - `serverInfo = { name: 'wbfm-pet', version: '5.7.0' }`；
  - `listTools()` 返回 7 个描述符；
  - `callTool()` 未知工具返回 null，非法参数抛 `McpInvalidParamsError`。

修改 `packages/core/src/mcp/index.ts` 与 `packages/core/package.json` exports（若使用子路径）：

- 导出 `createPetMcpContext` / `createPetChannelClient`。

新增 `apps/web/src/lib/server/pet/endpoint-auth.ts`（`lib/server/pet` 子域 barrel 导出）：

- `assertLoopbackHost(request)`（与 public-route 同规则，避免依赖私有函数）；
- `authenticatePetEndpoint(request, 'mcp' | 'obs')`：读 endpoints，返回 `{ ok, status }`；
- `petEndpointRateLimit(key, perMin)`：进程内滑动窗口（token bucket），默认 60/min；
- `resolvePetOrigin(request)`：返回设置页展示用 origin。

新增 `apps/web/src/app/api/pet/mcp/route.ts`：

- `POST`：
  1. 回环 Host 校验；
  2. 读 `pet-endpoints.json`：未启用/无 token → 404；
  3. Bearer 不匹配 → 401；
  4. 限流 → 429 + `retry-after`；
  5. `readJsonBody` → `handleMcpMessage(message, createPetMcpContext({ client }))`；
  6. 通知返回 204，其余 200；
- `dynamic = 'force-dynamic'`，`runtime = 'nodejs'`。

新增 `apps/web/src/app/api/pet/endpoints/route.ts`（设置页专用，走 `defineRoute`）：

- `GET`：返回 `{ mcp: { enabled, token }, obs: { enabled, token, modelId }, urls: { mcp, obs } }`；
- `PATCH`：`{ target: 'mcp' | 'obs', enabled?: boolean, rotate?: boolean, modelId?: string }`；
  - 开启且 token 为空 → 生成；
  - `rotate: true` → 生成新 token；
  - 关闭不删除 token（便于再次开启保持地址）；
  - 返回更新后的状态；
- `urls.mcp = `${origin}/api/pet/mcp``，`urls.obs = `${origin}/pet/obs?token=...``。

### 3.4 设置 UI

新增 `apps/web/src/features/voice/settings/pet/pet-endpoint-settings.tsx`：

- 标题「外部端点（v5.7）」；
- Pet MCP：开关、地址复制、token 掩码展示、轮换、关闭；
- OBS：开关、地址复制、token 掩码展示、轮换、关闭、模型选择（`obs.modelId`）；
- 全部操作经 `/api/pet/endpoints`；
- `data-testid`：`pet-mcp-section`、`pet-mcp-enabled`、`pet-mcp-url`、`pet-mcp-rotate`、`pet-obs-section`、`pet-obs-enabled`、`pet-obs-url`、`pet-obs-rotate`、`pet-obs-model`；
- 在 `apps/web/src/features/voice/settings/avatar-section.tsx` 的 presence 小节后渲染。

## 4. S9 OBS 透明源

### 4.1 页面与校验

新增 `apps/web/src/app/pet/obs/page.tsx`（Server Component）：

- 读取 `searchParams.token`；
- `obs.enabled !== true` → `notFound()`（404）；
- token 不匹配 → `forbidden()`（403）；
- 通过则渲染 `<PetObsStage modelId={obs.modelId ?? 'haru'} token={token} />`；
- 不读取应用登录态、不注入 pet bridge。

启用 Next `experimental.authInterrupts = true`（`apps/web/next.config.mjs`），新增 `apps/web/src/app/forbidden.tsx`（极简 403 文案）。

新增 `apps/web/src/app/pet/obs/layout.tsx`：

- 透明背景、无侧栏、`data-pet` 标记。

新增 `apps/web/src/features/pet/obs/pet-obs-stage.tsx`（`'use client'`）：

- 只挂 `AvatarCanvasRouter`（或等价角色渲染器）；
- 不挂：命中盒、拖拽、右键菜单、气泡、字幕、工作信号、语音、SSE、设置同步、bridge 上报；
- `data-testid="pet-obs-stage"`。

修改 `apps/web/src/features/avatar/animation/content/use-motion-content.ts`：

- 存在 URL `token` query 时，请求 `/api/motion-content?token=...`（OBS 无应用 token）。

### 4.2 motion-content token

修改 `apps/web/src/app/api/motion-content/route.ts`：

- 若 query `token` 命中 `obs.enabled && obs.token` → 直接返回 `jsonOk(createMotionContentService(...).get())`；
- 否则走原 `defineRoute`（应用 token 校验）。

### 4.3 设置页

- 复用 `pet-endpoint-settings.tsx` 的 OBS 小节；
- 展示地址：`<origin>/pet/obs?token=<token>`；
- 轮换后地址自动更新；
- 文案明示「只读、无气泡/字幕/菜单，默认关闭」。

## 5. S10 收口

- `pnpm check` 全绿；
- 定向单测：presence/typing、endpoints store、MCP tools、OBS auth；
- 手工冒烟：MCP initialize/tools list/7 calls；OBS 有效/无效/关闭三态；
- 文档：本目录 README/spec/contracts/tasks、`version-summary.md`、发行说明、blog、路线图状态；
- 4h 长跑与安装包沿用 v5.6 M6 口径，留给发布步骤。

## 6. 验证命令

```powershell
pnpm check
pnpm --filter @wbfm/shared test
pnpm --filter @wbfm/core test
pnpm --filter @wbfm/web test
pnpm --filter @wbfm/desktop test
node apps/desktop/scripts/pet-input-spike.mjs
```

## 7. 回滚

- M7 失败：移除 optionalDependency 与 typing 开关，保留 Tier 1；代码开关默认关闭，风险为零。
- M8/M9 出现问题：设置页关闭对应端点即 404，无需迁移/回滚数据库。
