# v5.7 契约：被看见

> 本文件是 v5.7 的字段/路由/工具真源；实现与测试以本文件为准。
> 所有新增字段均为**可选或带缺省值**，旧调用方无需同步升级；本版零数据库迁移。

## 1. 设置（voice 域）

```ts
// packages/shared/src/schemas/media/voice/pet.ts
petTypingEnabled?: boolean; // 默认 false；仅 petPresenceEnabled=true 时生效
```

缺省值：

```ts
PET_VOICE_SETTINGS_DEFAULTS = {
  // v5.6 既有字段不变
  petTypingEnabled: false,
};
```

## 2. 在场样本与事件

```ts
// packages/shared/src/pet/presence.ts
export interface PetActivitySample {
  at: number;
  mousePxPerSec: number;
  idleSeconds: number;
  locked: boolean;
  /** v5.7：最近 60s 按键次数（只计数，不含键值） */
  keysPerMin: number;
  /** v5.7：最近 3s 内有按键 */
  typing: boolean;
}

export interface PetPresenceSettings {
  enabled: boolean;
  sensitivity: PetPresenceSensitivity;
  /** v5.7：键入增强开关；缺省 false */
  typingEnabled: boolean;
}

export interface PetPresenceEvent {
  state: PetPresenceState;
  since: number;
  intensity: number;
  /** v5.7：本事件产生时是否处于连续输入；缺省 false */
  typing?: boolean;
}
```

净化规则：

- `keysPerMin`：非有限数 → 0；负数 → 0；上限 600。
- `typing`：仅 `true` 保留，其余 → false。
- `typingEnabled`：仅 `true` 保留，其余 → false。

## 3. 端点凭证文件

文件：`<dataRoot>/pet-endpoints.json`，权限 0600，原子写。

```ts
export const PET_ENDPOINTS_FILE = 'pet-endpoints.json';

export interface PetEndpointToken {
  enabled: boolean;
  token: string; // 48 位 hex；未生成时为空串
}

export interface PetEndpointsState {
  version: 1;
  updatedAt: string; // ISO
  mcp: PetEndpointToken;
  obs: PetEndpointToken & { modelId?: string };
}

export function createDefaultPetEndpoints(): PetEndpointsState;
export function sanitizePetEndpointsState(input: unknown): PetEndpointsState;
// token 生成在 @wbfm/core/pet（node:crypto），shared 保持浏览器可导入：
// export function createPetEndpointToken(): string;
```

缺省/损坏行为：返回 `createDefaultPetEndpoints()`（两项 disabled、token 空），不抛错。

## 4. 桌面控制通道

### 4.1 授权

- 路径前缀 `/pet/`：
  - `enabled() === false` → `404 { error: 'not_found' }`；
  - Bearer 与 `mcp.token` 不一致 → `401 { error: 'unauthorized' }`。
- 其他路径：沿用 `computer-channel.json` 的 token。
- 授权读取带 1s 缓存；轮换 token 后最迟 1s 生效。

### 4.2 `POST /pet/status`

请求体：`{}`。

```ts
export interface PetStatusResponse {
  open: boolean;
  modelId: string;
  presenceEnabled: boolean;
  presencePaused: boolean;
}
```

### 4.3 `POST /pet/command`

```ts
export type PetCommandRequest =
  | { action: 'open'; modelId?: string }
  | { action: 'close' }
  | { action: 'say'; text: string; durationMs?: number }
  | { action: 'play'; quickAction: PetQuickAction }
  | { action: 'comfort'; scale?: number; opacity?: number; quiet?: boolean }
  | { action: 'model'; modelId: string };

export interface PetCommandResponse {
  ok: true;
  open: boolean;
  modelId: string;
}
```

约束：

- `say.text`：1–120 字；`durationMs` 1000–15000，缺省 4000。
- `play.quickAction`：`toggle-mute | toggle-proactive | play-eat-rice | play-called-fat`。
- `comfort`：至少一个字段；`scale` 0.6–1.5，`opacity` 0.2–1。
- `model` / `open.modelId`：走 `normalizeAvatarModelId`，非法回落默认。
- 含 `presence`/`privacy`/`typing` 字段 → 422 `{ error: 'presence_not_allowed' }`。
- 桌宠未打开时 `say`/`play` 返回 409 `{ error: 'pet_closed' }`。
- `close` 走外部关闭：不抢主窗焦点，也不记为「用户主动关闭」。

### 4.4 审计

`<dataRoot>/logs/pet-mcp.jsonl`，每行：

```json
{"at":"2026-11-27T10:00:00.000Z","tool":"pet_say","ok":true,"durationMs":12}
```

- 不含参数、文本、token；
- 512KB 轮转为 `pet-mcp.jsonl.1`。

## 5. Pet MCP

### 5.1 传输

- `POST /api/pet/mcp`（HTTP streamable，无状态、单消息）；
- 回环 Host 限定；
- `authorization: Bearer <obs? no: mcp.token>`；
- `404`：未启用 / 无 token；
- `401`：token 不匹配；
- `429`：超过 60 次/分钟，带 `retry-after`；
- 通知消息返回 `204`。

### 5.2 工具（7 个）

| 名称 | 参数 | 说明 |
|---|---|---|
| `pet_status` | `{}` | 读取开关/模型/presence 状态 |
| `pet_open` | `{ modelId?: string }` | 打开桌宠 |
| `pet_close` | `{}` | 关闭桌宠 |
| `pet_say` | `{ text: string, durationMs?: number }` | 气泡台词，不触发 TTS |
| `pet_play_action` | `{ action: 'toggle-mute' \| 'toggle-proactive' \| 'play-eat-rice' \| 'play-called-fat' }` | 播放白名单动作 |
| `pet_set_comfort` | `{ scale?: number, opacity?: number, quiet?: boolean }` | 只改视觉/舒适 |
| `pet_switch_model` | `{ modelId: string }` | 原位换模型 |

返回：MCP `content: [{ type: 'text', text: JSON.stringify(result) }]`；失败 `isError: true`。

### 5.3 禁止

- 不提供 presence/隐私/键入开关工具；
- 不接受任意脚本、键值、文件路径；
- 不触发审批自动通过。

## 6. OBS

### 6.1 页面

- URL：`/pet/obs?token=<obs.token>`；
- `obs.enabled !== true` → HTTP 404；
- token 不匹配 → HTTP 403；
- 有效 → 只读舞台，无气泡/字幕/菜单/命中盒/语音/SSE。

### 6.2 内容接口

`GET /api/motion-content?token=<obs.token>`：

- token 命中 `obs.enabled && obs.token` → 返回 `{ success: true, data: MotionContent }`；
- 否则走应用内 token 校验（`x-wbfm-token` 或 `?token=<app token>`）。

## 7. 设置接口

`GET /api/pet/endpoints`：

```json
{
  "mcp": { "enabled": false, "token": "" },
  "obs": { "enabled": false, "token": "", "modelId": "haru" },
  "urls": { "mcp": "http://127.0.0.1:42337/api/pet/mcp", "obs": "http://127.0.0.1:42337/pet/obs?token=" }
}
```

`PATCH /api/pet/endpoints`：

```ts
{
  target: 'mcp' | 'obs';
  enabled?: boolean;
  rotate?: boolean;
  modelId?: string;
}
```

规则：

- 开启且 token 为空 → 生成；
- `rotate: true` → 生成新 token（无论开关）；
- 关闭不删除 token；
- `modelId` 只接受合法模型 id，否则 422。

## 8. 错误码汇总

| HTTP | code | 场景 |
|---|---|---|
| 401 | `unauthorized` | MCP/OBS token 不匹配 |
| 403 | 页面 403 | OBS token 不匹配 |
| 404 | `not_found` | 端点未启用 / 页面未启用 |
| 409 | `pet_closed` | 桌宠未打开时说话/播动作 |
| 422 | `invalid_args` / `presence_not_allowed` | 参数非法 / 试图改 presence |
| 429 | `rate_limited` | MCP 超限 |
