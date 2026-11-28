# v5.10 任务：记得住日子（时间感与纪念）

> 勾选即代表完成并有测试/验收证据；M0 未冻结前不动代码。
> 关联：[选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md)

## M0 决策与契约冻结

- [x] D1 首版范围：时间块、纪念日 CRUD、纪念日提醒、时间线、每周回顾、导出/导入
- [x] D2 存储：`v063` 纯加法，仅新增 `avatar_self_dates` 与两个索引
- [x] D3 时间口径：本地时区、`day_1` 优先、排除当前会话、最多 2 行 80 字、`now` 可注入
- [x] D4 纪念日模型：公历按年重复、可选 `year`、`leadDays` 0–7、最多 20 条
- [x] D5 提醒口径：纪念日独立日额度 1，不占心愿额度/间隔/冷却；仍受安全闸门
- [x] D6 时间线：里程碑 + 纪念日 + 高重要度记忆 + 档案创建，倒序分页 20
- [x] D7 每周回顾：面板 `temporal.weekly` + 周一主动说起一次，占心愿额度
- [x] D8 导出/导入：`version: 1` + 可选 `dates`，`title + month + day` 去重
- [x] D9 质量口径：定向测试 + `eval:self` 扩展 + `pnpm check` / `selftest`
- [x] 冻结 `spec.md` / `contracts.md` / 本文

## M1 数据层

- [x] `packages/database/src/migrations/v063-self-dates.ts`：建表 + 两个索引
- [x] `runner.ts` 注册 63，`LATEST_SCHEMA_VERSION = 63`
- [x] `v063` 迁移测试：建表、默认值、重复执行、v62 旧库升级
- [x] shared：`SELF_DATE_KINDS`、`SelfDate` / `SelfDateView` / `SelfTimelineEntry` / `SelfTemporalOverview`
- [x] shared：`SELF_EVENT_ACTIONS` 加 `date.create/update/delete/remind` 与 `review.remind`
- [x] shared 常量：条数、标题、提前天数、时间线分页与重要度、回顾窗口、独立日额度
- [x] 仓储：`self-date-repo.ts` + `self-repo` 门面 + `self-mappers` 日期映射
- [x] 会话仓储：`latestMessageAtExcept`
- [x] 审计仓储：`countSince` / `latestSince`（额度与去重不依赖最近 200 条）
- [x] 仓储测试：日期 CRUD、排序、去重查询、`markAnnounced`、时间窗计数
- [x] 迁移测试断言同步：51 个文件的版本断言改为 63
- [x] 验收：database typecheck + 全量 99 文件/363 测试通过

## M2 时间感注入

- [x] `packages/core/src/self/temporal/self-time.ts`：本地日期格式化、相处起点、天数、距上次聊天
- [x] 里程碑标签抽到 `self-milestone-labels.ts`，`self-relation.ts` 改为复用
- [x] `buildSelfBlock` 追加「此刻」与「临近的日子」，新增 `conversationId` 入参
- [x] `assemblePromptBlocks` 传入 `conversationId`；主动发起轮不传
- [x] core 测试：第 1 天、跨天、跨年、无其他会话、无档案、关闭自我
- [x] 验收：提示词出现「此刻」行；两行合计 ≤80 字；关闭自我后整块为 null

## M3 纪念日管理

- [x] `packages/core/src/self/temporal/self-date.ts`：校验、上限、CRUD、`SelfDateView` 计算
- [x] `GET/POST /api/self/dates`、`PATCH/DELETE /api/self/dates/[id]`
- [x] `_schemas.ts` 追加日期 schema（含「该月合法日期」由 core 统一校验）
- [x] 面板 `temporal/self-date-list.tsx` + `self-date-form.tsx`：添加、启停、编辑、删除确认
- [x] i18n：`self.dates.*` 中英同步
- [x] 测试：非法日期 422、上限 422、404、启停后 daysUntil 为 null
- [x] 验收：添加后按最近发生日排序；删除需确认

## M4 纪念日提醒

- [x] `claimSelfInitiative` 追加日期分支与 `source` 判别联合
- [x] 当天/提前提示词；写 `last_announced_on` 与 `date.remind` 审计
- [x] 独立日额度：当天 `date.remind` 最多 1 条，不占心愿额度/间隔/冷却
- [x] 现有 initiative 测试补 `source: 'desire'`；新增日期优先、同年去重、独立额度不扣心愿
- [x] `/api/chat/proactive` 兼容日期分支；通知/气泡通道不变
- [x] 验收：同日重复领取只提醒一次；先发纪念日再发心愿仍可成功

## M5 时间线与每周回顾

- [x] `self-timeline.ts`：四类来源合并、过滤、稳定排序、分页
- [x] `self-review.ts`：近 7 天计数 + 相处天数 + 下一个日子
- [x] 周一主动说起：仅周一、每周一次、占心愿额度与间隔、无活动跳过、审计 `review.remind`
- [x] `GET /api/self/timeline`；`GET /api/self` 增加 `temporal`
- [x] 面板 `temporal/self-review-card.tsx` 与 `self-timeline.tsx`（默认折叠、加载更多）
- [x] i18n：`self.review.*` / `self.timeline.*`
- [x] 测试：合并顺序、重要度过滤、分页、7 天窗口计数、周一回顾去重与额度
- [x] 文件行数：前端拆入 `features/self/temporal/`，`use-self.ts` 保持 235 行
- [x] 验收：时间线倒序且无重复；回顾数字与数据库记录一致

## M6 导出、导入与评测

- [x] 导出快照追加 `dates`；Markdown 导出追加「她记得的日子」小节
- [x] `validateSelfImport` / `applySelfImport` 支持 `dates`，结果增加计数
- [x] 去重键 `title + month + day`；重复导入幂等；旧文件可导入
- [x] `eval:self` 增加日期 fixtures 与 API 用例（CRUD、时间线、temporal、导入幂等）
- [x] 测试：导出含停用日期；导入不改本地记录
- [x] 验收：同一文件导入两次第二次全部跳过

## M7 评测与收口

- [x] 门禁：`pnpm check`、`pnpm selftest`（7/7）、`pnpm eval:self`（14/14）全绿
- [x] 定向：core 385/2243、database 99/363、web 348/1671
- [x] 文档：版本总结 [version-summary.md](./version-summary.md)、发行说明、blog 3 篇、plan 与 roadmap 索引
- [x] 版本号：`5.10.0` 同步并通过 `sync-version:check`
- [x] 提交与推送：只推工蜂 `tencent`
- [x] 发布：`v5.10.0` tag（2026-11-28 已打并推工蜂 `tencent`）
