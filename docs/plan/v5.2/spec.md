# v5.2 规格：会隔离

> 状态：📐 M0 草案（待评审）
> 关联：[选题](./README.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 原则：只隔离 CLI 子代理与 PowerShell 进程树；零数据库迁移。

## 1. 目标

1. CLI 子代理与 PowerShell 在独立宿主进程中执行，默认以 AppContainer 运行；
2. 宿主只能读写授权根、只读应用资源与依赖，写系统目录与数据根被 OS 拒绝；
3. 沙箱不可用时无人值守 fail-closed，人工态显式确认降级并审计；
4. 宿主可观测：启动、停止、崩溃、超时、降级与任务结果都有记录；
5. v5.1 内置工具守卫、快照与回滚行为不回归。

## 2. 非目标

- macOS/Linux 等价隔离；
- 内核驱动、容器、虚拟机、云沙箱；
- 托管 Next 服务整体沙箱化；
- 目录递归快照与回滚；
- 流程级沙箱策略（v5.2 只做全局策略，流程级留后续）；
- 内容安全与 prompt injection 检测。

## 3. 架构

```mermaid
flowchart LR
  A[托管服务 / Electron 主进程] --> B[SandboxHostManager]
  B --> C[CLI / PowerShell 子进程]
  B --> D[FileGuard 授权根]
  B --> E[Audit / Health]
```

- **宿主管理器**：运行在任务实际执行进程（CLI 在托管服务，桌面控制在主进程），负责策略、
  ACL 同步、任务生命周期与审计；不向任务暴露 Electron/DB；
- **任务进程**：由管理器直接以 AppContainer / Low IL 令牌 CreateProcess 启动，继承文件边界；
- **app_layer 降级**：仍可经 `host-entry.mjs` 独立宿主进程执行（M1 路径）。

> M3 实测：AppContainer 内的 Node 创建带管道子进程会被 Windows 命名管道隔离阻塞，
> 因此沙箱任务改为管理器直执行；边界由令牌保证，不依赖嵌套宿主。

宿主脚本随包放在 `resources/sandbox/host.mjs`，以 `--host` 参数启动，标准输入输出走 NDJSON 协议。

## 4. 沙箱模式

| 模式 | 说明 | 判定 |
|---|---|---|
| `appcontainer` | 首选：AppContainer profile + ACL + 网络能力 | 创建 profile、派生 SID、`CreateProcess` 成功 |
| `low_integrity` | 降级：受限令牌 + Low 完整性 | AppContainer 不可用但令牌创建成功 |
| `app_layer` | 二次降级：仅沿用 v5.1 cwd/审批约束 | 前两者都不可用 |

- 启动时探测一次，结果缓存；
- 模式变化（例如系统策略变化）重新探测并写审计；
- 运行详情与健康面板显示「当前模式 + 是否降级 + 原因」。

## 5. ACL 规则

AppContainer SID 授予：

| 对象 | 权限 |
|---|---|
| 应用资源、宿主脚本、内置 Node、node_modules | 读取 + 执行 |
| FileGuard 授权根 | 修改（含子目录） |
| 宿主临时目录 | 修改 |
| 数据根（数据库、密钥、备份、快照） | 无 |
| 系统目录、盘根 | 无 |

- 授权根变化时增量授予/撤销；
- 宿主退出后不删除工作区文件；profile 只在卸载/重置时删除；
- ACL 操作失败视为沙箱不可用，进入降级流程。

## 6. 生命周期

- 首次任务按需启动，后续复用；
- 空闲 `10min` 回收；退出前取消所有在途任务；
- 崩溃自动重启，`1min` 内最多 3 次，超过后标记不可用；
- 关闭使用 `5s` 宽限，随后终止进程树；
- 任务超时默认 `15min`，超时终止该任务进程树并返回失败。

## 7. 协议

NDJSON，单行一条消息，最大 1MB：

| 方向 | 消息 | 关键字段 |
|---|---|---|
| 主→宿主 | `hello` | `protocolVersion` |
| 宿主→主 | `ready` | `hostId, mode, pid` |
| 主→宿主 | `task` | `id, kind(cli/powershell), command, args, cwd, timeoutMs` |
| 宿主→主 | `stdout` / `stderr` | `id, chunk` |
| 宿主→主 | `permission` | `id, request`（CLI 权限帧透传） |
| 主→宿主 | `permissionResult` | `id, allow` |
| 宿主→主 | `done` | `id, exitCode, signal, durationMs` |
| 主→宿主 | `cancel` | `id` |
| 双向 | `ping` / `pong` | `ts` |

约束：

- 宿主不解析业务语义，只做执行与转发；
- 主进程校验 `task.cwd` 必须命中 FileGuard 授权根；
- `permission` 沿用现有 CLI 审批回调，缺省拒绝；
- 协议错误或未知字段按 fail-closed 处理。

## 8. 策略与降级

- 设置键 `sandbox.mode`：`sandbox`（默认）／`app_layer`／`off`；
- 请求沙箱但实际为 `low_integrity`：标记「降级运行」，不影响执行；
- 请求沙箱但只能 `app_layer`：
  - 无人值守：抛 `SANDBOX_UNAVAILABLE`，拒绝执行；
  - 人工态：弹确认「本次降级为应用层约束」，确认后执行并写 `sandbox_degraded` 审计；
- `off` 仅人工可设，需二次确认，并在运行详情持续显示风险徽标。

## 9. 审计与健康

审计事件：

- `sandbox_host_started`：hostId、模式、pid；
- `sandbox_host_stopped`：原因（idle/crash/shutdown）；
- `sandbox_degraded`：请求模式、实际模式、原因、确认人；
- `sandbox_denied`：越界路径/命令、任务 id；
- `sandbox_task_finished`：kind、exitCode、durationMs、mode。

健康面板展示：宿主状态、模式、pid、最近任务时间、最近错误、重启次数。

## 10. 安全边界

- 覆盖 CLI 子代理与 PowerShell 的进程树；
- 不覆盖托管服务进程与 Electron 主进程；
- 应用层 FileGuard 仍是第一道边界，沙箱是第二道；
- 宿主只读依赖目录，避免命令篡改运行时；
- 网络默认允许（`internetClient`），后续可按工具收紧。

## 11. 错误码

| 码 | HTTP/语义 | 场景 |
|---|---|---|
| `SANDBOX_UNAVAILABLE` | 503 | 请求沙箱但只能降级且无人值守 |
| `SANDBOX_DENIED` | 403 | 任务 cwd/路径越界或协议拒绝 |
| `SANDBOX_TASK_TIMEOUT` | 504 | 任务超时 |
| `SANDBOX_PROTOCOL_ERROR` | 500 | 非法消息、版本不匹配、宿主提前退出 |

## 12. 测试与验收

| 层 | 用例 |
|---|---|
| 协议 | 编解码、未知字段、版本不匹配、1MB 上限 |
| 主进程 | 启动/复用/空闲回收/崩溃重启上限/超时终止进程树 |
| ACL | 授权根授予与撤销、系统目录与数据根不可写 |
| 策略 | sandbox / low_integrity / app_layer 三态、无人值守拒绝、人工降级审计 |
| CLI | 只读任务、写授权根、写工作区外被拒 |
| PowerShell | 人工态执行、越界拒绝、无人值守仍禁单 |
| E2E/自测 | `pnpm selftest` 增加「沙箱越界拒绝 + 降级」；无 AppContainer 环境跳过并标注 |

验收对应 [选题 §7](./README.md) 的 9 条；每条至少一个自动化或显式手工用例。
