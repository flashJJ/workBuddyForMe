# v5.13 任务清单

> 规格：`docs/plan/v5.13/spec.md`　决策：`docs/plan/v5.13/README.md`
> 进度：2026-11-29，M1–M5 代码已落地，门禁与包测试通过；E2E 与 `eval:self` 待有服务环境时补跑。

## M1 迁移 v64 与仓储改 selfKey

- [x] 新增 `packages/database/src/migrations/v064-self-emotion-ownership.ts`
  - [x] `readSelfKey` 从 `settings_kv.voice.avatarModelId` 取值，回落 `DEFAULT_AVATAR_MODEL_ID`
  - [x] 创建 `self_emotion_states`，按复合分/更新时间合并旧 `assistant_emotion_states`
  - [x] 合并 `highestLevelEver` / `levelFloor` / `recentEvents` / `updatedAt`
  - [x] 重建 `emotion_events`：`self_key NOT NULL`、`assistant_id` 可空 `ON DELETE SET NULL`、净化悬空外键
  - [x] 重建 `relationship_milestones`：`self_key NOT NULL`、`UNIQUE(self_key, milestone_key)`、同 key 取最早
  - [x] 建 `idx_emotion_events_self`、`idx_emotion_events_assistant`、`idx_milestone_unique`、`idx_milestone_self`
- [x] `packages/database/src/migrations/runner.ts` 注册 version 64
- [x] `packages/database/src/repositories/emotion/emotion-state-repo.ts` 改 `self_key`
- [x] `packages/database/src/repositories/emotion/emotion-event-repo.ts` 改 `add/listBySelf/restoreOne/deleteBySelf`
- [x] `packages/database/src/repositories/ops/relationship-milestone-repo.ts` 改 `selfKey`，统计全局
- [x] 更新仓储测试与 `LATEST_SCHEMA_VERSION` 断言到 64
- [x] 新增 `v064-self-emotion-ownership.test.ts`

验证：`pnpm --filter @wbfm/database test`、`typecheck` 均通过。

## M2 情绪服务与提示词读全局

- [x] `packages/core/src/emotion/emotion-service.ts` 改全局 selfKey
- [x] `packages/core/src/chat/turns/emotion-gate.ts` 同步门面签名
- [x] `packages/core/src/chat/context/turn-context-assembly.ts` 改 `emotion.view()`
- [x] `packages/core/src/chat/context/assembly/prompt.ts` 称呼闸门使用全局状态
- [x] `packages/core/src/chat/orchestrator/finalize/turn-finalize.ts` 保留来源助手
- [x] 更新 `emotion-service.test.ts`、`emotion-relationship-service.test.ts`、`emotion-turn-integration.test.ts`
- [x] 新增跨助手用例：A 记录 → B 读到同一状态

验证：`pnpm --filter @wbfm/core test` 通过。

## M3 里程碑、检查点与自我域读取

- [x] `packages/core/src/emotion/milestone-service.ts` 改 `list/evaluate/evaluateAll`
- [x] `apps/web/src/lib/server/server-scheduler.ts` 保持 `evaluateAll()`
- [x] `apps/web/src/app/api/schedules/due/route.ts` 保持 `evaluateAll()`
- [x] `packages/core/src/self/temporal/self-time.ts` 改 `findBySelf(selfKey)`
- [x] `packages/core/src/self/temporal/self-review.ts` 改 `findBySelf(selfKey)`
- [x] `packages/core/src/self/temporal/self-timeline.ts` 改 `findBySelf(selfKey)`
- [x] `packages/core/src/self/relation/self-relation.ts` 改 `findBySelf` + `listBySelf`
- [x] 更新里程碑与 self temporal/relation 测试

验证：`pnpm --filter @wbfm/core test` 通过。

## M4 API 与前端全局化

- [x] 新增 `apps/web/src/app/api/self/emotion/route.ts`（GET / DELETE）
- [x] 新增 `apps/web/src/app/api/self/milestones/route.ts`（GET）
- [x] 删除旧 `/api/assistants/[id]/emotion` 与 `/relationship/milestones` 路由
- [x] 保留 `/api/assistants/[id]/emotion/event`（来源助手）
- [x] `emotion-panel.tsx` 去掉助手选择器
- [x] `emotion-detail-view.tsx` 改 `/api/self/emotion`，事件行显示来源助手名
- [x] `use-emotion-expression.ts` 改 `/api/self/emotion`，去掉 assistantId 参数
- [x] 同步 `use-chat-events.ts`、`use-chat-pet-relay.ts`
- [x] `relationship-level-view.tsx` 改全局情绪与里程碑
- [x] `use-relationship-milestones.ts` 改 `/api/self/milestones`
- [x] `settings.ts` 更新重置文案
- [x] 更新 E2E `tests/e2e/relationship-v20.spec.ts` 的 URL
- [x] MSW 门禁通过

验证：`pnpm --filter @wbfm/web test`、`typecheck`、`pnpm check` 通过。

## M5 备份、报告与收口

- [x] `packages/shared/src/backup.ts` 升 `CURRENT_BACKUP_SCHEMA_VERSION = 10`
- [x] `packages/core/src/backup/export/export.ts` 按 `selfKey` 分组事件
- [x] `packages/core/src/backup/restore/tracks/restore-emotion.ts` 支持新旧条目与合并
- [x] `packages/core/src/backup/restore/tracks/restore-milestones.ts` 支持新旧条目
- [x] `packages/core/src/backup/restore/restore.ts` 传入 `resolveSelfKey(deps)`
- [x] `apps/web/src/app/api/relationship-report/route.ts` 只聚合当前 selfKey
- [x] `relationship-report-html-labels.ts` 调整 `unlock` 文案
- [x] 更新备份往返与旧档兼容测试
- [x] 更新 v5.12 已知边界说明（已标注 v5.13 解决）
- [x] 更新 `docs/roadmap/v5.13.0-release-notes.md`
- [x] `pnpm eval:self` 实跑（14/14，经 `scripts/eval/with-server.mjs`）
- [x] E2E 实跑（`relationship-v20` 3/3，dev 冷编译已加预热与超时）

验证：`pnpm check`、`pnpm selftest`、`pnpm --filter @wbfm/database test`、`pnpm --filter @wbfm/core test`、`pnpm --filter @wbfm/web test` 通过。

## 收口检查

- [x] `git status` 无意外文件（仅本次计划内改动）
- [x] 未新增依赖
- [x] 单文件 ≤300 行、目录直接文件 ≤12
- [x] 版本号已按用户要求提升到 5.13.0，并 `pnpm sync-version` 同步
- [x] 只动本仓工作区，未推远端
