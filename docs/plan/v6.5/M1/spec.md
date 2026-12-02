# v6.5 M1 私聊窗语音输入 Spec

> 对应 `docs/plan/v6.5/README.md` §5 M1 与 [contracts.md](../contracts.md) §4
> 本里程碑只做「私聊窗能开口」与麦克风租约；窗口驻留（M2）与轻打扰（M3）不在范围内。

## 1. 目标与验收

| 编号 | 交付 | 验收 |
|---|---|---|
| T1 | 放开 ASR 的窗口角色限制：主窗与私聊窗都可武装 | 两个窗口都出现免手按钮 |
| T2 | 武装前 claim（`reason:'asr'`），授予后才进入监听；拒绝则不武装 | 单测 + 真机 |
| T3 | 被撤销（revoked）：停 VAD、丢弃在途识别、清空缓冲、电平归零 | 真机：旧窗 ≤300ms 停采 |
| T4 | 主动解除或窗口关闭：best-effort release，owner 回落主窗 | 真机：关窗后 owner=main |
| T5 | 重新获得出口后 VAD 重新校准（effect 重建 detector/buffer） | 真机：连续两次夺回都能进入采集 |
| T6 | 复用现有免手按钮/错误提示，不新增页面 | 无新 UI 组件 |

**不做**：窗口置顶/贴边（M2）、窗口级静音（M3）、识别结果入草稿（P1）、真实拾音质量评估。

## 2. 实现

### 2.1 武装前授权

`useHandsfreeVoice` 增加两个可选回调：

```ts
beforeArm?: () => Promise<boolean>; // 武装前拿语音出口租约
onDisarm?: () => void;             // 关闭武装后释放租约
```

- 有 `beforeArm` 时走异步路径：`armPending` 防重入，授予后 `setArmed(true)`；拒绝或异常保持未武装；
- 没有 `beforeArm` 时保持同步武装，兼容原有调用方与单测；
- 卸载后不再写状态（`aliveRef`），避免关窗后 setState。

### 2.2 会话侧接线

`useChatVoiceCompanion`：

- `canArm` 改为只看设置（`asrEnabled && inputMode==='vad'`），窗口角色与 owner 不再写死；
- `claimForCapture`：已是 owner 直接放行，否则 `claim('asr')`；异常返回 false；
- `releaseCapture`：仍为 owner 时 `release()`；非 owner 是 no-op；
- `revoked` 效果：停播 + `handsfree.disarm()`，撤销路径不调用 release（出口已易主）。

### 2.3 VAD 重校准

`useVadMonitor` 在 `enabled=false` 的 cleanup 中已销毁 AudioContext/Stream/Worklet 并重置 detector/buffer，因此重新武装天然完成重校准，M1 不额外加状态。

## 3. 文件改动

| 文件 | 改动 |
|---|---|
| `apps/web/src/features/voice/use-handsfree-voice.ts` | `beforeArm/onDisarm`、异步武装防重入、卸载保护 |
| `apps/web/src/features/voice/use-handsfree-voice.test.tsx` | 新增 2 条租约用例 |
| `apps/web/src/features/chat/hooks/use-chat-voice-companion.tsx` | `canArm` 放开、claim/release 接线、revoked 停麦 |
| `docs/plan/v6.5/M1/spec.md` / `tasks.md` | 本里程碑记录 |

## 4. 验证

```powershell
pnpm --filter @wbfm/web exec vitest run src/features/voice/use-handsfree-voice.test.tsx
pnpm --filter @wbfm/web typecheck
pnpm audit:patterns
pnpm check:lines
pnpm check:structure
pnpm check:cycles
```

## 5. 完成定义

- 两个窗口都能武装，任一时刻只有一路采集；
- 被撤销窗口 ≤300ms 停采、电平归零；
- 解除武装/关窗后 owner 回落主窗；
- 不新增 UI 组件、不改窗口驻留与静音逻辑。

## 6. 实际结果（2026-12-03）

- 单测：`use-handsfree-voice` 9 条 PASS（新增 beforeArm 授予/拒绝、onDisarm 两条路径）；chat-page 7 条不回归；
- 门禁：web typecheck 通过；`audit:patterns` / `check:lines` / `check:structure` / `check:cycles` 全绿；
- 真机（CDP，双窗口）9/9 PASS：
  - 主窗武装 → 私聊窗武装夺麦：旧窗停采 185ms，新窗进入采集 280ms；
  - 主窗抢回：旧窗停采 184ms，新窗进入采集 184ms；
  - 同一时刻仅一路 `handsfree-level`；关窗后 owner 回落 main；解除武装后停采复位；
  - 报告：`D:\caches\temp\wbfm-v65-m1-report.json`。
- 环境限制：Windows 隐私设置拒绝桌面应用麦克风（`NotAllowedError: Permission denied by system`），真机采集用 WebAudio 合成低电平 MediaStream 替身，验证的是 VAD 管线启停与租约互斥；真实拾音需在系统设置里允许麦克风后复跑（M5 前补一次真实麦克风矩阵）。
