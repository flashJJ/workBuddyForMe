# v5.2 契约：会隔离

> 状态：📐 M0 草案（待评审）
> 关联：[选题](./README.md) · [规格](./spec.md) · [任务](./tasks.md)
> 约定：策略与 schema 放 `@wbfm/shared`；协议与 Win32 封装放 `apps/desktop/src/main/sandbox`；零数据库迁移。

## 1. 常量

追加到 `packages/shared/src/constants/tools.ts` 的 v5.2 区块：

| 常量 | 值 | 用途 |
|---|---|---|
| `SANDBOX_PROTOCOL_VERSION` | 1 | 宿主协议版本 |
| `SANDBOX_HOST_IDLE_MS` | 600_000 | 宿主空闲回收 |
| `SANDBOX_TASK_TIMEOUT_MS` | 900_000 | 单任务默认超时 |
| `SANDBOX_SHUTDOWN_GRACE_MS` | 5_000 | 关闭宽限 |
| `SANDBOX_RESTART_LIMIT` | 3 | 窗口内最大重启次数 |
| `SANDBOX_RESTART_WINDOW_MS` | 60_000 | 重启统计窗口 |
| `SANDBOX_MAX_MESSAGE_BYTES` | 1_048_576 | 单条 NDJSON 上限 |
| `SANDBOX_MODES` | `sandbox / app_layer / off` | 用户可选策略 |
| `SANDBOX_EFFECTIVE_MODES` | `appcontainer / low_integrity / app_layer` | 实际运行模式 |

## 2. Schema

新增 `packages/shared/src/schemas/flow/sandbox/index.ts`，从 flow barrel 导出：

```ts
export const SANDBOX_MODES = ['sandbox', 'app_layer', 'off'] as const;
export type SandboxMode = (typeof SANDBOX_MODES)[number];

export const SANDBOX_EFFECTIVE_MODES = [
  'appcontainer',
  'low_integrity',
  'app_layer',
] as const;
export type SandboxEffectiveMode = (typeof SANDBOX_EFFECTIVE_MODES)[number];

export const sandboxSettingsSchema = z.object({
  mode: z.enum(SANDBOX_MODES),
  network: z.boolean(),
  hostIdleMs: z.number().int().min(60_000).max(3_600_000),
});
export type SandboxSettings = z.infer<typeof sandboxSettingsSchema>;

export const sandboxStatusSchema = z.object({
  state: z.enum(['stopped', 'starting', 'running', 'unavailable']),
  mode: z.enum(SANDBOX_EFFECTIVE_MODES),
  degraded: z.boolean(),
  degradedReason: z.string().nullable(),
  hostId: z.string().nullable(),
  pid: z.number().int().nullable(),
  lastTaskAt: z.string().nullable(),
  lastError: z.string().nullable(),
  restarts: z.number().int().nonnegative(),
});
export type SandboxStatus = z.infer<typeof sandboxStatusSchema>;
```

## 3. 设置键

| 键 | 默认 | 说明 |
|---|---|---|
| `sandbox.mode` | `sandbox` | `sandbox / app_layer / off` |
| `sandbox.network` | `true` | 宿主是否声明 `internetClient` |
| `sandbox.hostIdleMs` | 600000 | 空闲回收 |

## 4. 审计与错误码

`AUDIT_EVENT_KINDS` 追加：

- `sandbox_host_started`
- `sandbox_host_stopped`
- `sandbox_degraded`
- `sandbox_denied`
- `sandbox_task_finished`

`ERROR_CODES` 追加：

| 码 | 状态 |
|---|---|
| `SANDBOX_UNAVAILABLE` | 503 |
| `SANDBOX_DENIED` | 403 |
| `SANDBOX_TASK_TIMEOUT` | 504 |
| `SANDBOX_PROTOCOL_ERROR` | 500 |

## 5. 宿主协议（desktop）

新增 `apps/desktop/src/main/sandbox/protocol.ts`：

```ts
export const sandboxMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), protocolVersion: z.number().int() }),
  z.object({
    type: z.literal('ready'),
    hostId: z.string(),
    mode: z.enum(SANDBOX_EFFECTIVE_MODES),
    pid: z.number().int(),
  }),
  z.object({
    type: z.literal('task'),
    id: z.string(),
    kind: z.enum(['cli', 'powershell']),
    command: z.string(),
    args: z.array(z.string()),
    cwd: z.string(),
    timeoutMs: z.number().int().positive(),
  }),
  z.object({ type: z.literal('stdout'), id: z.string(), chunk: z.string() }),
  z.object({ type: z.literal('stderr'), id: z.string(), chunk: z.string() }),
  z.object({ type: z.literal('permission'), id: z.string(), request: z.unknown() }),
  z.object({ type: z.literal('permissionResult'), id: z.string(), allow: z.boolean() }),
  z.object({
    type: z.literal('done'),
    id: z.string(),
    exitCode: z.number().int().nullable(),
    signal: z.string().nullable(),
    durationMs: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('cancel'), id: z.string() }),
  z.object({ type: z.literal('ping'), ts: z.number() }),
  z.object({ type: z.literal('pong'), ts: z.number() }),
]);
export type SandboxMessage = z.infer<typeof sandboxMessageSchema>;
```

约束：单行 ≤ 1MB；未知 `type` 或版本不匹配 → `SANDBOX_PROTOCOL_ERROR` 并终止宿主。

## 6. 主进程接口

新增 `apps/desktop/src/main/sandbox/host-manager.ts`：

```ts
export interface SandboxTaskInput {
  kind: 'cli' | 'powershell';
  command: string;
  args: string[];
  cwd: string;
  timeoutMs?: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  requestPermission?: (request: unknown) => Promise<boolean>;
}

export interface SandboxTaskResult {
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  mode: SandboxEffectiveMode;
}

export interface SandboxHostManager {
  ensureStarted(): Promise<SandboxStatus>;
  runTask(input: SandboxTaskInput): Promise<SandboxTaskResult>;
  cancel(taskId: string): void;
  status(): SandboxStatus;
  shutdown(reason: 'idle' | 'quit' | 'reset'): Promise<void>;
}
```

职责：

- 启动前校验 `cwd` 命中 FileGuard 授权根，否则 `SANDBOX_DENIED`；
- 沙箱不可用时按策略抛 `SANDBOX_UNAVAILABLE` 或经确认后降级；
- 任务超时终止进程树并抛 `SANDBOX_TASK_TIMEOUT`；
- 写 5 个审计事件，更新健康状态。

## 7. 宿主启动契约

| 项 | 值 |
|---|---|
| 可执行 | `resources/server/node/node.exe`（打包内置 Node） |
| 脚本 | `resources/sandbox/host.mjs` |
| 参数 | `--host` |
| 标准流 | stdin/stdout 走 NDJSON，stderr 仅诊断 |
| 令牌 | AppContainer 优先；失败降级 Low 完整性；再失败降级普通 spawn |
| ACL | 读执行：应用资源、依赖；修改：授权根与宿主临时目录 |
| 网络 | `sandbox.network=true` 时声明 `internetClient` |

## 8. Preload 桥

`window.wbfm.sandbox`：

```ts
interface WbfmSandboxBridge {
  getStatus(): Promise<SandboxStatus>;
  onStatusChange(cb: (status: SandboxStatus) => void): () => void;
}
```

渲染层只读状态；策略修改走设置页既有链路。

## 9. 数据与迁移

- 无数据库迁移，`LATEST_SCHEMA_VERSION` 保持 58；
- 沙箱设置存 settings JSON；
- 宿主与任务状态在内存 + 审计账本，不新增表。

## 10. 测试契约

- 协议编解码与非法消息：纯单测；
- 主进程生命周期：注入假宿主进程，覆盖复用、空闲回收、崩溃重启上限、超时；
- ACL/沙箱集成：仅在 Windows 且 AppContainer 可用时运行，否则 `describe.skip` 并输出原因；
- 策略降级：单测覆盖三态与无人值守拒绝；
- selftest：新增「沙箱越界拒绝 + 降级」场景。
