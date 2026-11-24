# v5.2 版本总结：会隔离

> 版本：5.2.0（2026-11-25）
> 主题：**会隔离**——把 CLI 子代理与 PowerShell 关进受限工具宿主
> 状态：✅ 已发布（tag `v5.2.0`，推工蜂；按小版本策略不构建安装包、不推 GitHub）
> 迁移：无（`LATEST_SCHEMA_VERSION` 保持 58）
> 方案：[README](./README.md) · [规格](./spec.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 发行说明：[v5.2.0-release-notes.md](../../roadmap/v5.2.0-release-notes.md)

## 1. 交付结论

v5.1 把内置文件工具关进了授权根；v5.2 把「扩展进程」也关进去：CLI 子代理与桌面控制 PowerShell 在 AppContainer（不可用时低完整性）环境中执行，命令写不到授权根之外。沙箱不可用时不再悄悄放开：无人值守 fail-closed，人工态必须显式确认降级，并写入审计账本。

## 2. 功能清单

### R1 共享沙箱运行时

- 新增 `@wbfm/sandbox` 包：NDJSON 宿主协议、koffi Win32 封装、AppContainer profile、ACL 授权、低完整性令牌、模式探测；
- 沙箱模式下由调用方直接 `CreateProcess` 启动任务（匿名管道 stdio），不驻留宿主进程；
- 宿主进程仅在 `app_layer` 路径保留，用于不支持的平台。

### R2 AppContainer 与 ACL

- 按 profile 授予授权根修改权限、宿主临时目录与 node 只读执行；
- 授权根变更时自动同步（新增授权、撤销移除）；
- 探测顺序：AppContainer → 低完整性 → 应用层，结果按进程缓存；
- 失败不静默：降级原因进入状态与审计。

### R3 CLI 与 PowerShell 接入

- CLI 子代理经 `SandboxTaskRunner` 执行，`cwd` 仍先过 FileGuard，权限帧由宿主旁路审批；
- 桌面控制 PowerShell 复用同一运行时，`network:false`，cwd 固定宿主临时目录；
- 脚本参数编码、UTF-8 输出与 v5.1 行为一致。

### R4 策略、降级与可观测

- 设置项：模式（沙箱 / 应用层 / 关闭）、出网、空闲回收；
- `decideSandboxPolicy` 统一判定：无人值守一律拒绝降级，人工态需 `sandboxDegradedConfirmed`；
- 审计 5 事件：`sandbox_host_started/stopped/degraded/denied/task_finished`；
- 健康面板：策略、实际模式、pid、最近任务、重启次数、最近错误（`/api/sandbox/status` 5s 轮询）。

### R5 质量收口

- `pnpm selftest` 扩展为 7 个场景，新增「沙箱越界拒绝」与「沙箱降级」；
- 宿主崩溃、重启上限演练用例：崩溃后任务失败并记次，窗口内超限标记不可用；
- 沙箱包 16 个用例通过（协议、管理器、探测、ACL、真实边界、PowerShell）。

## 3. 里程碑

| 阶段 | 结果 |
|---|---|
| M0 | spec / contracts / tasks 完成，六项决策定稿 |
| M1 | 宿主协议、宿主入口、管理器骨架与协议测试 |
| M2 | koffi Win32 封装、AppContainer profile/ACL、低完整性降级、真机 PoC |
| M3 | CLI 子代理接入共享沙箱运行时，cwd 守卫与权限帧 |
| M4 | 桌面控制 PowerShell 接入，无人值守仍禁单 |
| M5 | 策略、降级确认、5 个审计事件、健康面板与状态接口 |
| M6 | selftest 扩容、崩溃/重启演练、门禁全绿、版本文档与 tag（小版本策略：无安装包） |

## 4. 与方案的差异

- 原方案是「常驻宿主进程 + 主进程经 IPC 下发」。真机验证发现 AppContainer 内 Node 创建带管道的子进程会被命名管道隔离卡死，改为由托管服务进程/桌面主进程直接以受限令牌启动任务；
- 因此宿主以「任务执行器」形式存在，`app_layer` 路径仍走宿主进程；
- 健康事件推送桥暂缓：宿主运行在服务端进程，渲染层改走状态接口轮询。

## 5. 验证

- sandbox 包 16/16；shared 60/60（含三态策略）；core CLI / subagent / settings 定向通过；web 沙箱运行时 2/2；
- `pnpm check` 全绿（typecheck/lint/行数/结构/循环/MSW/ASCII/资产/surfaces/E2E 隔离/bug 回归/模式门禁）；
- `pnpm selftest` 7/7，其中「沙箱越界拒绝」在真机 AppContainer 下通过。

## 6. 已知限制

- 只覆盖 CLI 子代理与桌面控制 PowerShell 的进程树；托管服务进程本身仍与用户同权限；
- 非 Windows 平台没有 OS 级隔离，只有应用层约束；
- `window_list.processName` 在 AppContainer 内为空（系统限制，已在运行详情注明）；
- 健康状态依赖 5s 轮询，宿主事件不实时推送；
- Nightly 变异阈值上调到 60 仍待连续两次达标观察。
