# v5.2 任务：会隔离

> 状态：✅ M6 收口完成（变异阈值仍待观察），v5.2.0 已发布
> 关联：[选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md)
> 约定：每个里程碑结束跑定向测试；构建与安装包只在真正大版本时交给 CI。

## M0 方案与决策

- [x] 选题、范围、Non-Goals
- [x] 六项关键决策：AppContainer + 低 IL、CLI + PowerShell、人工确认降级、默认出网、ACL 自动同步、宿主复用 + 空闲回收
- [x] `spec.md` / `contracts.md` / `tasks.md`
- [ ] 评审通过并冻结范围

## M1 宿主协议与骨架

- [x] shared：沙箱常量/schema、5 个审计事件、4 个错误码、i18n 映射
- [x] `sandbox/protocol.ts`：NDJSON 编解码、1MB 上限、版本校验
- [x] `sandbox/host-entry.mjs`：宿主入口，`--host` 模式，stdout/stderr 转发
- [x] `sandbox/host-manager.ts`：启动/复用/取消/关闭，先接普通 spawn
- [x] 宿主测试：复用、空闲回收、超时终止
- [x] 协议单测：非法消息、未知类型、超长行

验收：宿主可执行 echo 类命令并正确回收；协议测试通过。

## M2 AppContainer 与 ACL

- [x] koffi Win32 封装：`CreateAppContainerProfile`、`DeriveAppContainerSidFromAppContainerName`、`CreateProcess`（含安全能力属性）
- [x] ACL：资源只读执行、授权根修改、宿主临时目录；授权根变更时同步
- [x] Low 完整性降级路径：受限令牌 + Low IL
- [x] 探测与缓存：AppContainer → Low IL → app_layer
- [x] PoC 测试：宿主内写系统目录/数据根失败，写授权根成功（不可用环境跳过）

验收：Windows 上真实 AppContainer 边界成立；不可用环境能明确降级。

> 本机实测（2026-11-24）：AppContainer 授权根可写、非授权目录与 System32 被拒；
> Low IL 进程带 `S-1-16-4096`，Medium 完整性目录写入被拒。D/E 盘不支持
> `setintegritylevel`，Low IL 写入测试自动跳过。

## M3 CLI 子代理接入

- [x] CLI 子代理改为经 `SandboxHostManager.runTask`
- [x] 权限帧透传：`permission` / `permissionResult` 保持缺省拒绝
- [x] `cwd` 先过 FileGuard，再下发宿主
- [x] 任务取消与进程树回收
- [x] 测试：只读任务、写授权根、写工作区外拒绝、取消

验收：CLI 在宿主内完成一次只读与一次受限写入；越界被拒并审计。

> 实现说明（2026-11-25）：沙箱运行时抽为 `@wbfm/sandbox`，由托管服务进程（CLI 实际执行处）
> 直接以 AppContainer / Low IL 启动任务进程。原因：AppContainer 内的 Node 创建带管道子进程
> 会被 Windows 命名管道隔离阻塞（`spawn` 同步卡死），直执行边界等价且 stdio 稳定；
> `host-entry.mjs` 保留给 app_layer 宿主路径。桌面端 M4 复用同一包。

## M4 PowerShell / 桌面控制接入

- [x] PowerShell 执行改走宿主
- [x] 无人值守仍永久禁单；人工态逐次审批
- [x] 脚本参数编码与 UTF-8 输出不变
- [x] 测试：人工态执行、越界拒绝、无人值守拒绝

验收：桌面控制可用性与 v5.1 一致，边界由宿主兜底。

> 实现说明（2026-11-25）：`createPowerShellRunner` 支持注入 `SandboxTaskRunner`，
> 桌面控制共用同一沙箱（`network:false`，cwd 固定宿主临时目录）；AppContainer 内
> 窗口枚举 / UIA / 焦点脚本均实测可用。无人值守禁单由 core 流程策略兜底
> （`engine-agent` T3.5 与 schedule 用例），桌面层无旁路。
> 已知差异：AppContainer 查询不到其他进程名，`window_list.processName` 为空。

## M5 策略、降级与可观测

- [x] 设置键与设置页：模式、网络、空闲回收
- [x] 无人值守 fail-closed；人工确认降级 + `sandbox_degraded` 审计
- [x] 5 个审计事件写入
- [x] 健康状态：模式、pid、最近任务、重启次数、最近错误
- [x] 健康面板：设置页展示策略、实际模式、重启与最近错误（5s 轮询）
- [ ] Preload 桥：宿主运行在托管服务进程，渲染层改走 `/api/sandbox/status`；事件推送桥待需要时补
- [x] 测试：三态策略、降级审计、状态接口

验收：不可用场景可观测、可解释、可拒绝。

> 实现说明（2026-11-25）：`settings.sandboxSettings`（mode/network/hostIdleMs）驱动运行时重建；
> `decideSandboxPolicy` 统一三态判定：无人值守拒绝降级、人工态需 `sandboxDegradedConfirmed`；
> 审计事件由宿主管理器与 runner 回调写入账本；健康状态经 API 轮询，暂不做事件推送。

## M6 质量收口与发布

- [x] `pnpm selftest` 增加「沙箱越界拒绝 + 降级」场景
- [x] 崩溃/超时/重启演练用例
- [ ] Nightly 变异连续 2 次 ≥ 60%，`break` 上调到 60（待观察：需连续两次 Nightly 数据）
- [x] `pnpm check` 全绿
- [x] 版本文档、发行说明、blog、tag（小版本：只推工蜂，不构建/归档安装包）

验收：`pnpm check`、`pnpm selftest` 全绿；Windows 真机手工验收通过。

> 实现说明（2026-11-25）：`scripts/selftest.mjs` 改为多目标汇总并支持 SKIP；
> 新增 `packages/sandbox/src/__tests__/sandbox-selftest.test.ts`（越界拒绝在非
> AppContainer 环境自动跳过，降级场景跨平台可跑）；`host-manager.test.ts` 增加
> 宿主崩溃与重启上限演练。变异阈值保持 `break: 40`，连续两次 ≥60 后再上调。

## 依赖与顺序

| 阶段 | 依赖 | 说明 |
|---|---|---|
| M1 | 无 | 可先用普通 spawn 打通协议 |
| M2 | M1 | AppContainer PoC 风险最高，失败则先落 Low IL |
| M3 | M1、M2 | CLI 接入前先保证 cwd 守卫 |
| M4 | M3 | 复用同一宿主与协议 |
| M5 | M3/M4 | 策略与 UI 可并行 |
| M6 | 全部 | 质量门禁与发布 |

## 风险闸门

- AppContainer PoC 不通过时，不阻塞 M1/M3：先以 Low IL 交付，AppContainer 留补丁；
- 沙箱不可用时禁止静默降级到 `app_layer`；
- 宿主不得加载数据库、密钥或 Electron 模块；
- 新增 CLI/PowerShell 入口必须复用同一宿主，不得旁路。
