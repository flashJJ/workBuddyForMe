# v6.5 M1 任务清单

> 规格：[spec.md](./spec.md)；契约：[../contracts.md](../contracts.md) §4
> 状态：✅ 已完成（2026-12-03）

## 1. 武装前授权

- [x] `use-handsfree-voice.ts`：`beforeArm` 异步门禁、`armPending` 防重入
- [x] `use-handsfree-voice.ts`：`onDisarm` 回调 + `aliveRef` 卸载保护
- [x] 无 `beforeArm` 时保持同步武装（旧调用方兼容）

## 2. 会话接线

- [x] `use-chat-voice-companion.tsx`：`canArm` 放开窗口角色限制
- [x] `claimForCapture`：非 owner 先 `claim('asr')`，异常不武装
- [x] `releaseCapture`：解除武装时释放租约
- [x] revoked 效果：停播 + `handsfree.disarm()`

## 3. 单测

- [x] beforeArm 授予后才武装、拒绝保持未武装
- [x] 主动解除与失去条件都触发 onDisarm
- [x] 既有 9 条 handsfree 用例不回归

## 4. 真机

- [x] 主窗武装 → 私聊窗夺麦：旧窗停采 185ms、新窗采集 280ms
- [x] 主窗抢回：旧窗停采 184ms、新窗采集 184ms
- [x] 同一时刻仅一路电平条；关窗后 owner=main；解除武装复位
- [x] 报告 `D:\caches\temp\wbfm-v65-m1-report.json`（9/9 PASS）
- [x] 真实麦克风复跑：系统权限开启后 9/9 PASS（旧窗停采 139–140ms）

## 5. 门禁

- [x] `pnpm --filter @wbfm/web typecheck`
- [x] `pnpm --filter @wbfm/web exec vitest run src/features/voice/use-handsfree-voice.test.tsx`
- [x] `pnpm audit:patterns` / `check:lines` / `check:structure` / `check:cycles`

## 6. 完成定义

- 两个窗口都能武装，任一时刻只有一路采集；
- 撤销 ≤300ms 停采，解除/关窗释放；
- 无新增 UI 组件，不改 M2/M3 范围。
