# v5.7 选题：被看见（草案）

> 状态：代码完成（2026-11-27，M7–M9 已落地；M10 人工验收/发布待执行）
> 主题：**被看见**——键入增强 spike、Pet MCP 与 OBS 透明只读源
> 来源：[scheduled/v5.6-14](../../roadmap/scheduled/v5.6-14-pet-presence.md)（v5.7 由该方案拆出）
> 关联：[规格](./spec.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 基线：v5.6 代码完成（schema 60）；本版预计**零迁移**

## 1. 一句话

v5.6 让桌宠在用户安静工作时也在场；v5.7 让桌宠能被外部看见与驱动——键入节奏作为可选增强，Pet MCP 让外部 AI 通过独立令牌控制桌宠，OBS 透明源让直播/录制拿到只读画面。

## 2. 为什么是这三块

| 能力 | 风险 | 本版策略 |
|---|---|---|
| S7 打字增强 | 高：原生 ABI、杀软、反作弊 | 先 spike `uiohook-napi`；五项验收不过就放弃，不阻塞 M8/M9 |
| S8 Pet MCP | 中高：新本机公网面、权限、审计 | 复用本机 control channel `/pet/*`，独立 Bearer，默认关闭 |
| S9 OBS 透明源 | 中：独立只读页、token | 独立 token，默认关闭，无气泡/字幕/菜单 |
| S10 收口 | 低 | 门禁、文档、发行说明、版本总结 |

## 3. 已确认决策（M0，2026-11-27）

| # | 决策 | 结论 |
|---|---|---|
| D1 | 版本拆分 | v5.6 在场 / v5.7 端点，已确认 |
| D2 | 原生钩子选型 | **spike `uiohook-napi` 优先**；最小 N-API 作为备选，不在本版实现 |
| D3 | Pet MCP 拓扑 | **复用本机 control channel**，新增 `/pet/*` 命名空间，不新开端口 |
| D4 | OBS token 生命周期 | **独立长期 token + 手动轮换**，默认关闭，只在设置页展示 |
| D8 | MCP 能否改 presence | **不允许**；MCP 只能改视觉/舒适/开关桌宠，不碰 presence/隐私/键入开关 |
| D10 | 键入增强默认值 | **默认关闭**，独立开关，只在 presence 开启时可用 |
| D11 | MCP/OBS 凭证存储 | 数据根 `pet-endpoints.json`（0600，原子写），**零数据库迁移** |
| D12 | 起手顺序 | **M7 → M8 → M9 → M10** |

## 4. 范围

### 4.1 S7 打字增强（可失败）

- `uiohook-napi` 以 optionalDependency 引入，动态 `require`，加载失败静默降级；
- 只统计**按键次数/分钟与连续输入段**，不记录键值、不落盘、不上传；
- `PetActivitySample` 增加 `keysPerMin`/`typing`，`PetPresenceEvent` 增加可选 `typing`；
- 设置页新增「打字节奏（实验）」开关，默认关闭，presence 关闭时禁用；
- spike 脚本输出加载结果、5 秒样本、CPU 时间差；打包态/Defender/反作弊/卸载残留按清单人工验收。

### 4.2 S8 Pet MCP

- 7 个工具：`pet_status`、`pet_open`、`pet_close`、`pet_say`、`pet_play_action`、`pet_set_comfort`、`pet_switch_model`；
- 独立 Bearer token，默认关闭；关闭时 404，token 无效 401，超限 429；
- 桌面端 control channel 新增 `/pet/status`、`/pet/command`，由 `pet-endpoints.json` 授权；
- Web 端新增 `/api/pet/mcp`，用 `handleMcpMessage` + pet context 转发到桌面通道；
- 审计落 `logs/pet-mcp.jsonl`（只记工具名/结果/耗时，不记参数）。

### 4.3 S9 OBS 透明只读源

- `/pet/obs?token=...` 服务端校验：未启用 404、token 无效 403；
- 只渲染角色，不挂命中盒、菜单、气泡、字幕、语音与 SSE；
- OBS 模型从 `pet-endpoints.json.obs.modelId` 读取，设置页可选；
- `/api/motion-content` 支持 OBS query token 复用；
- 设置页展示/复制/轮换/关闭 OBS 地址。

### 4.4 S10 收口

- `pnpm check`、定向单测、MCP 冒烟、OBS 冒烟；
- 版本总结、发行说明、blog、路线图状态更新；
- 4h 长跑与安装包按 v5.6 M6 同口径留给发布步骤。

## 5. 里程碑

| 阶段 | 内容 | 验收 |
|---|---|---|
| M7 | 键入聚合 + 原生 provider + 设置 + spike 脚本 + 单测 | 默认关闭；开启后按键计数正确；禁用/隐私/暂停 1s 内停钩；加载失败不崩 |
| M8 | token 文件 + 桌面 `/pet/*` + core 客户端/工具 + Web MCP 路由 + 设置 UI | 7 工具可用；关闭 404；无效 token 401；超限 429；presence 不可改 |
| M9 | OBS 校验页 + 只读舞台 + motion-content token + 设置 UI | 无效 token 403；关闭 404；Alpha 正常；无敏感 UI |
| M10 | 门禁、文档、总结 | `pnpm check` 全绿；定向测试通过；文档齐全 |

## 6. 不做（Non-Goals）

- 最小 N-API 自研钩子（仅作为 D2 备选，不在本版实现）；
- 键值/窗口标题/屏幕内容采集，云端上传；
- MCP 改 presence/隐私/键入开关，或自动批准写操作；
- OBS 双向交互、弹幕、字幕、语音；
- 新开 MCP 端口、独立桌面进程、Tauri 重写；
- 公开分发、官网、增长功能。

## 7. 风险

| 风险 | 应对 |
|---|---|
| 原生钩子被 Defender/反作弊拦截 | 默认关闭；加载失败静默降级；文档明示；spike 不通过即放弃 |
| MCP 暴露面被滥用 | 默认关闭、独立 token、回环 Host、限流、审计、工具白名单 |
| token 泄漏 | 只在设置页展示；可一键轮换；文件 0600；不写入日志 |
| OBS 页泄漏主窗能力 | 独立只读舞台，不挂 bridge/SSE/菜单；服务端 token 校验 |
| 行数门禁 | 新文件 ≤300 行；桌宠新逻辑放 `pet/mcp/`、`presence/` 子域 |

## 8. 进度

- [x] M0 决策（2026-11-27）：顺序、钩子选型、MCP 拓扑、OBS token 已确认。
- [x] M7 键入 spike（代码与单测完成；打包态/Defender/反作弊/卸载残留待人工验收）
- [x] M8 Pet MCP（7 工具、独立 token、默认关闭、限流与审计）
- [x] M9 OBS（`/pet/obs` 403/404 校验、只读舞台、motion-content token、设置页地址）
- [ ] M10 收口

## 9. 关联

### 实施记录

- M7（2026-11-27）：`uiohook-napi@1.5.5` 作为 optionalDependency；`presence/typing.ts` 聚合 + `presence/native-input.ts` 惰性加载；样本/事件/设置增加 typing 字段；spike 脚本 2s 冒烟通过（加载成功、CPU 0.00%）；shared 488 / desktop 282 测试通过。
- M8（2026-11-27）：`pet-endpoints.json`（0600 原子写）承载 MCP/OBS 开关与 token；桌面 control channel 增 `/pet/status`、`/pet/command` 与独立 Bearer；core 7 工具 + Web `/api/pet/mcp`；设置页端点小节；关闭 404/无效 401/超限 429/关宠 409；审计 `logs/pet-mcp.jsonl`。
- M9（2026-11-27）：`/pet/obs` 服务端校验（未启用 404 / token 无效 403），只读舞台不挂命中盒/气泡/字幕/菜单/SSE；`use-motion-content` 支持 URL token；设置页展示/复制/轮换 OBS 地址；`pnpm --filter @wbfm/web build` 通过（`/pet/obs` 动态路由）。
- 真机修复（2026-11-28）：Electron 45 对 `getSystemIdleState(0)` 抛 `Invalid time value`，锁屏检测改用 1s 阈值；采样器对空闲/锁屏/键入依赖异常统一降级，避免主进程 uncaught。
- 可见性修复（2026-11-28）：键入开始/结束补发同态事件，桌宠在连续输入时切 `behavior.work-focus`；舞台增加 `data-typing` 供验收。
- 自动化验收（2026-11-28）：CDP/Playwright 驱动 dev 应用，A0–A5 共 22 项 PASS；同时修复 SearXNG 一键启动的旧容器挂载复用与慢引擎探针问题。
- 待人工验收：打包态加载、4h CPU、Defender、反作弊暂停、卸载残留；OBS 浏览器源 Alpha。

- 来源方案：[v5.6-14-pet-presence](../../roadmap/scheduled/v5.6-14-pet-presence.md)
- 前序版本：[v5.6 在身边](../v5.6/README.md)
- 路线图：[docs/roadmap](../../roadmap/README.md)
