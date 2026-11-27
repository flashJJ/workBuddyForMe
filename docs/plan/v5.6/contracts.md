# v5.6 契约：在身边

> 状态：规划中（2026-11-27），待 M0 评审
> 关联：[选题](./README.md) · [规格](./spec.md) · [任务](./tasks.md)

## 1. 迁移与兼容

- 本版**零迁移**，`LATEST_SCHEMA_VERSION` 保持 60；
- presence/scale/opacity/quiet/OBS/MCP 开关全部进 settings JSON；
- 不新增表、不新增列、不改事件表；
- 旧库缺省值由 schema 默认值补齐；
- 若 M0 发现 token 需要独立存储，只允许纯加法迁移 `v061`，并在 M0 明确。

## 2. 共享类型

新增 `packages/shared/src/pet/presence.ts`，并从 `packages/shared/src/pet.ts` 重导出：

```ts
export type PetPresenceState = 'active' | 'working' | 'idle' | 'away';
export type PetWorkState = 'thinking' | 'writing' | 'waiting' | 'error' | 'done';

export interface PetActivitySample {
  at: number;
  mousePxPerSec: number;
  idleSeconds: number;
  locked: boolean;
}

export interface PetPresenceEvent {
  state: PetPresenceState;
  since: number;
  intensity: number; // 0..1，仅用于呼吸/摆动幅度
}

export interface PetPresenceSettings {
  enabled: boolean;
  sensitivity: 'low' | 'balanced' | 'high';
}

/** v5.6：舒适控制（连续缩放 / 不透明度 / 安静模式） */
export interface PetComfortSettings {
  scale: number;
  opacity: number;
  quiet: boolean;
}

export const PET_SCALE_MIN = 0.6;
export const PET_SCALE_MAX = 1.5;
export const PET_OPACITY_MIN = 0.2;
export const PET_OPACITY_MAX = 1;
```

约束：

- `intensity` 只影响幅度，不参与状态判定；
- `since` 为状态进入时间（epoch ms），用于渲染层做淡入；
- 所有字段都经过 `sanitize` 后进入 IPC，超长/非有限数丢弃。

## 3. Settings

在 `packages/shared/src/schemas/media/voice.ts` 追加（全部 optional，带默认值）：

```ts
petPresenceEnabled: z.boolean().optional(),          // 默认 false
petPresenceSensitivity: z.enum(['low','balanced','high']).optional(), // 默认 balanced
petPrivacyMode: z.enum(['off','manual','auto']).optional(), // 默认 off
petScale: z.number().min(0.6).max(1.5).optional(),    // 默认 1
petOpacity: z.number().min(0.2).max(1).optional(),    // 默认 1
petQuietMode: z.boolean().optional(),                 // 默认 false
petObsEnabled: z.boolean().optional(),                // 默认 false
petMcpEnabled: z.boolean().optional(),                // 默认 false
```

在 `DEFAULT_VOICE_SETTINGS` 中补齐：

```ts
petPresenceEnabled: false,
petPresenceSensitivity: 'balanced',
petPrivacyMode: 'off',
petScale: 1,
petOpacity: 1,
petQuietMode: false,
petObsEnabled: false,
petMcpEnabled: false,
```

敏感 token（`petObsToken`/`petMcpToken`）按 flow 端点密钥方式处理：只存 sha256，创建/轮换时展示一次明文，UI 只显示脱敏值。

## 4. IPC

| 方向 | channel | 载荷 | 说明 |
|---|---|---|---|
| main → pet | `pet:presence` | `PetPresenceEvent` | 4Hz 采样后按状态变化发送，不逐样本刷屏 |
| pet → main | `pet:presence-config` | `PetPresenceSettings` | 桌宠渲染层读取 settings 后上报；主进程不直读数据库 |
| pet → main | `pet:privacy` | `PetPrivacyMode` | 手动隐私/暂停 |
| pet → main | `pet:first-interaction` | `{ at, kind }` | 首次摸头/首次聊天，作为本地激活 |
| main → 主窗 | `pet:first-interaction` | `{ at, kind }` | 主进程转发；主窗仅用于 onboarding 文案/本地计数 |
| pet → main | `pet:comfort` | `PetComfortSettings` | 缩放/透明度/安静模式；主进程只做视觉应用 |
| main → main | `pet:model-applied` | 已有 | 不变 |

`WbfmPetBridge` 追加：

```ts
onPresence(cb: (event: PetPresenceEvent) => void): () => void;
reportFirstInteraction(kind: 'touch' | 'chat'): void;
reportComfort(settings: PetComfortSettings): void;
```

安全边界：

- 发送方身份校验沿用 `pet-ipc.ts` 的 `fromMain` / `fromPet`；
- `PetPresenceEvent` 必须走 shared `sanitize`，拒绝非有限数、非法枚举、超长 `since`；
- `pet:first-interaction` 只接受 `touch` / `chat` 两个枚举，频率限 1 次/秒。

## 5. PresenceEngine 常量

新增 `apps/desktop/src/main/pet/pet-presence.ts`，常量集中导出，便于单测与设置页展示：

```ts
export const PRESENCE_SAMPLE_HZ = 4;
export const PRESENCE_BUFFER_SAMPLES = 60;
export const PRESENCE_ACTIVE_WINDOW_MS = 15_000;
export const PRESENCE_IDLE_AFTER_MS = 60_000;
export const PRESENCE_AWAY_AFTER_MS = 120_000;
export const PRESENCE_ENTER_DEBOUNCE_MS = 5_000;
export const PRESENCE_EXIT_DEBOUNCE_MS = 15_000;
```

灵敏度映射（建议，M0 可调）：

| 灵敏度 | active 窗口 | idle 阈值 | away 阈值 |
|---|---|---|---|
| low | 30s | 120s | 300s |
| balanced | 15s | 60s | 120s |
| high | 8s | 30s | 90s |

## 6. MCP 工具（v5.7）

新增 `packages/shared/src/schemas/pet-mcp.ts`，每个工具一个 Zod schema：

```ts
export const petSwitchModelArgsSchema = z.object({
  modelId: z.string().min(1).max(128),
}).strict();

export const petPlayBehaviorArgsSchema = z.object({
  behaviorId: z.string().min(1).max(128),
  interrupt: z.boolean().optional(),
}).strict();

export const petSetExpressionArgsSchema = z.object({
  expression: z.enum([...EXPRESSION_TAGS]),
}).strict();

export const petUpdateSettingsArgsSchema = z.object({
  scale: z.number().min(0.6).max(1.5).optional(),
  opacity: z.number().min(0.2).max(1).optional(),
  clickThrough: z.boolean().optional(),
  quiet: z.boolean().optional(),
}).strict();
```

工具与权限：

| 工具 | 权限 | 参数 | 说明 |
|---|---|---|---|
| `pet_status` | read | 无 | 是否打开、当前模型、presence、privacy |
| `pet_list_models` | read | 无 | 内置 + 已导入 VRM |
| `pet_switch_model` | write | `modelId` | 白名单；复用原位换模型 |
| `pet_play_behavior` | write | `behaviorId`, `interrupt?` | 只允许已加载 behavior |
| `pet_set_expression` | write | `expression` | 枚举 |
| `pet_get_settings` | read | 无 | 视觉/舒适字段 |
| `pet_update_settings` | write | `scale?`, `opacity?`, `clickThrough?`, `quiet?` | 不允许 presence/密钥/路径 |

调用失败：

- 参数校验失败 → JSON-RPC `-32602`，`data` 带字段详情；
- 未知工具 → `-32602`；
- 未授权 → HTTP 401；
- 功能关闭 → HTTP 404；
- 限流 → HTTP 429。

## 7. HTTP 路由与 token

| 路由 | 方法 | 鉴权 | 说明 |
|---|---|---|---|
| `/api/public/pet/mcp` | POST | `Authorization: Bearer <petMcpToken>` | MCP streamable HTTP；默认关闭 |
| `/pet/obs` | GET | `?token=<petObsToken>` | 只读透明页；默认关闭 |
| `/api/motion-content` | GET | 现有 token（query/header） | OBS 复用，不新增契约 |

Token 规则：

- `petMcpToken`：32 字节随机，sha256 存储；创建/轮换时展示一次；默认关闭；
- `petObsToken`：32 字节随机，sha256 存储；只授予 `/pet/obs` 与 `/api/motion-content` 读取；
- 两者都仅回环 Host；不接受 Cookie；不随备份导出明文；
- 轮换后旧 token 立即失效；
- 设置页提供“复制配置/地址”“轮换”“关闭”。

## 8. 校验与限额

| 项 | 限制 |
|---|---|
| presence 采样 | 4Hz；缓冲 60 样本 |
| presence IPC | 仅状态变化发送；1 秒内最多 4 条 |
| 首次互动 | 1 次/秒；本地计数 |
| 缩放 | 0.6–1.5；窗口 162×288–405×720 |
| 透明度 | 0.2–1；Linux no-op |
| MCP 调用 | 60 次/分钟；单次 < 50ms |
| OBS | 30fps 上限；页面隐藏暂停 |
| 字幕/气泡 | 沿用 `PET_SUBTITLE_MAX = 120` |

## 9. 测试契约

| 层 | 用例 |
|---|---|
| shared | presence 枚举/sanitize；settings 默认值；MCP 参数 schema |
| desktop | 状态机四态、滞回、灵敏度映射、隐私门、暂停 1s 内停采 |
| desktop | `pet:presence` 只发状态变化；非法载荷丢弃 |
| web | `usePetPresence` 映射；工作态映射；OBS 模式不挂交互 |
| web API | MCP 401/404/429/`-32602`；OBS token 403/404 |
| E2E | 首启无 Key 可见桌宠、首次摸头、暂停 presence、缩放/透明度持久化 |

## 10. 零迁移声明

- 不新增表/列；
- 不新增事件类型；
- 不改备份格式；
- settings JSON 新增字段全部 optional；
- 若 M0 改变 token 存储方式，只允许纯加法 `v061`。
