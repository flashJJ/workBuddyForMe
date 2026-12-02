# v6.4 M4 任务清单

> 规格：[spec.md](./spec.md)；契约：[../contracts.md](../contracts.md) §4
> 状态：✅ 已完成（2026-12-02，分支 `plan/v6.4`）

## 1. 场戏执行

- [x] `stage/directive/scene/scene-plan.ts`：cue → 动作 + actor 过滤 + skipped + 时长
- [x] `scene-plan.test.ts`：逐 cue、过滤、跳过、时长
- [x] `use-pet-directive.ts`：scene 查询、内联拒绝、预算、二次能力校验、receipt.skipped
- [x] `pet-stage.tsx`：传入 `translate`
- [x] `manifest.ts`：scenes 只列 ≤30s、可 plan、能力齐全的场戏
- [x] `manifest.test.ts`：清单场景全部可 plan 且 ≤30s
- [x] `execute.ts` / 回执：outcome 支持 skipped

## 2. 字幕播放对齐

- [x] `audio-playback-queue.ts`：`onFrameStart` 回调
- [x] `audio-playback-queue.test.ts`：有声帧触发、静音不触发、cancel 不触发
- [x] `use-voice-playback.ts`：`subscribeFrameStart`
- [x] `use-chat-voice-companion.tsx`：onAudio 只入队
- [x] `use-chat-pet-relay.ts`：帧开始订阅中继

## 3. 验证

- [x] web 单测：scene-plan / manifest / directive / 播放队列 / chat-page 共 77 用例 PASS
- [x] `pnpm typecheck`：18 任务全绿
- [x] `pnpm check:lines` / `check:structure` / `check:cycles`：通过
- [x] 真机：`pet_perform({sceneId:'moment.bow'})` 回 `completed`，`skipped.kinds=[look,behavior]`
- [x] 真机：字幕冒烟——同一条多分句回复气泡随播放逐段更新（首段 5.5s 出现，第二段 +2.6s 追加，speaking 期间变化）
- [x] 50 条逐轮 + 5 句批量抽样：M5 已完成（50/50；批量 5/5，首末间隔 6085ms）

## 4. 完成定义

- M4 全部勾选（50 条抽样并入 M5 验收）；
- 清单内场戏可执行；内联/多席/超长有明确原因；
- 字幕播放驱动，不再合成驱动。
