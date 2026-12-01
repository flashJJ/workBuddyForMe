# v6.3 M1 通道打通 Spec

> 对应 `docs/plan/v6.3/README.md` §3 P0-2 / §6 M1
> 前置：M0 契约已冻结（`packages/shared/src/schemas/pet/performance/`）

## 1. 目标

把 M0 的 `PetPerformanceCommand` 从「只有 schema」变成**能真正驱动桌宠**的请求-响应通道：

1. 主窗/主进程 → 桌宠窗：`pet:directive` 请求（带 `requestId`）+ 回执。
2. 桌宠执行器先支持 4 类单步指令：`say` / `expression` / `motion` / `pose`。
3. 失败必须有可读回执：`unknown_capability / busy / quiet / sleeping / dnd / channel_offline / unsupported_avatar`。
4. `prop / move / camera / lighting / scene / sequence` 明确回 `unsupported_avatar`（M2 再接）。

## 2. 通道决策

| 决策点 | 结论 |
|---|---|
| 通道名 | `pet:directive`（主窗 invoke）/ `pet:directive-request`（主进程 → 桌宠窗）/ `pet:directive-receipt`（桌宠窗 → 主进程） |
| 超时 | `PET_DIRECTIVE_TIMEOUT_MS = 20_000`（单步 say 上限 15s + 余量） |
| 并发 | 同一时刻只允许 1 条指令；重复调用回 `busy` |
| 关闭/换窗 | 待处理请求以 `aborted + channel_offline` 结束，不让调用方永久等待 |
| 校验位置 | 主进程用 `petPerformanceRequestSchema` / `petPerformanceReceiptSchema` 双向校验；渲染层再查能力清单 |
| 权限 | `pet:directive` 仅主窗可 invoke（`fromMain`）；回执仅当前桌宠窗可发（`fromPet`） |
| 完成语义 | M1 单步指令「触发成功」即 `completed`；sequence 的真实等待在 M2 实现 |
| 门控 | 安静 / 睡眠 / 勿扰在桌宠渲染层直接拒绝（`quiet / sleeping / dnd`）；预算在 M3 |

## 3. 执行语义（桌宠渲染层）

| 指令 | 行为 | 失败条件 |
|---|---|---|
| `say` | 走现有 `showLine` 气泡，时长缺省按字数估算（1–15s）；可选表情闪动；`tts` M1 忽略 | 文本超长由 schema 拦 |
| `expression` | `controller.flashExpression(tag, holdMs ?? 1200, 强度)`；强度 0..1 映射 1/2/3 | 控制器不支持 |
| `motion` | `controller.playScriptMotion(id, { loop, fadeMs })` | 清单无 id（`unknown_capability`）/ 播放返回 false（`unsupported_avatar`） |
| `pose` | `controller.playPose(id, holdMs ?? 2400)` | 同上 |
| 其余 kind | 直接拒绝 | `unsupported_avatar`（detail 说明 M1 未接） |

Live2D：`say` 可用；`motion/pose` 无控制器方法 → `unsupported_avatar`；`expression` 走 Live2D 的 `flashExpression`。

## 4. 文件与改动

### 新增

| 文件 | 内容 |
|---|---|
| `packages/shared/src/pet/directive.ts` | 三个通道名 + 超时常量 |
| `apps/desktop/src/main/pet/pet-directive.ts` | `PetDirectiveRelay`：校验、busy、转发、回执匹配、超时、关窗取消 |
| `apps/desktop/src/main/pet/pet-directive.test.ts` | relay 单测（成功/忙/离线/非法/超时/取消） |
| `apps/web/src/features/pet/stage/directive/execute.ts` | 4 类指令 → 控制器调用（纯逻辑，可测） |
| `apps/web/src/features/pet/stage/directive/use-pet-directive.ts` | 订阅桥、门控、能力清单校验、回执上报 |
| `apps/web/src/features/pet/stage/directive/execute.test.ts` | say/expression/motion/pose 成功与失败 |
| `apps/web/src/features/pet/stage/directive/use-pet-directive.test.ts` | 桥接 + 回执 + quiet/unknown 拒绝 |

### 修改

| 文件 | 改动 |
|---|---|
| `packages/shared/src/pet/bridge.ts` | 主窗 `perform`；桌宠窗 `onDirective` / `reportDirectiveReceipt` |
| `packages/shared/src/pet.ts` | 导出通道常量与 performance 请求/回执类型 |
| `apps/desktop/src/preload/index.ts` | 三个通道白名单实现（沙箱内联常量） |
| `apps/desktop/src/main/pet/pet-ipc.ts` | 注册 invoke + receipt 监听 |
| `apps/desktop/src/main/pet/pet-manager.ts` | relay 接线；关窗取消 |
| `apps/web/src/features/pet/pet-stage.tsx` | 挂 `usePetDirective` |

## 5. 验证

```powershell
pnpm --filter @wbfm/shared test
pnpm --filter @wbfm/desktop test:unit
pnpm --filter @wbfm/web exec vitest run src/features/pet/stage/directive
pnpm typecheck
pnpm check:lines
```

真机：启动桌面端，在主窗控制台执行

```js
await window.wbfm.pet.perform({ requestId: 'm1-say', command: { kind: 'say', text: 'M1 通道已打通', expression: 'joy' } })
await window.wbfm.pet.perform({ requestId: 'm1-motion', command: { kind: 'motion', id: 'motion.wave' } })
await window.wbfm.pet.perform({ requestId: 'm1-bad', command: { kind: 'motion', id: 'motion.none' } })
```

期望：前两条 `completed`，第三条 `rejected/unknown_capability`；桌宠气泡/挥手可见；桌宠关闭时 `channel_offline`。

## 6. 不做

- 不接 `prop / move / camera / lighting / scene / sequence`（M2）。
- 不做预算、工具面、MCP 扩展（M3）。
- 不改字幕优先级与私聊会话（M4）。
