# v5.16 计划：跨形象关系查看

> 主题：把 v5.15 的「提示切换形象」补成真正可见
> 版本：v5.16.0（无数据库迁移，`LATEST_SCHEMA_VERSION` 保持 65）
> 备份：schema 10 不变

## 1. 现状

关系与共同里程碑按 `selfKey` 归属。v5.15 在恢复预检里提示「归档含其他形象的关系，需切换形象查看」，但设置页只能看到当前形象的详情，其他形象的数据仍不可见。

## 2. 方案

### 2.1 只读接口

新增 `GET /api/self/relationship/avatars`：

- 从 `self_emotion_states` 读取全部形象状态；
- 从 `relationship_milestones` 汇总各形象里程碑数；
- 用 `displayLevelOf` 计算等级；
- 当前形象没有状态行时补一行默认值；
- 返回 `{ currentSelfKey, avatars[] }`，当前形象排第一。

### 2.2 关系面板列表

关系面板底部新增「各形象的关系」：

- 当前形象高亮「当前」；
- 每行显示形象名、关系等级、里程碑数；
- 非当前形象只读展示，不提供切换按钮（切换形象影响全局，仍走设置页形象模型）；
- 名称解析顺序：用户导入 VRM 名 → 内置 VRM i18n → Live2D i18n → 原始 selfKey 兜底。

### 2.3 实现

- 接口：`apps/web/src/app/api/self/relationship/avatars/route.ts`
- Hook：`use-self-relationship-avatars.ts`
- 组件：`relationship-avatars-list.tsx`
- 文案：`settings-relationship.ts`

## 3. 决策

| # | 决策 | 结果 |
|---|---|---|
| D1 | 是否自动合并关系 | 不合并；各形象独立 |
| D2 | 是否提供切换按钮 | 不提供，避免误切全局形象 |
| D3 | 数据范围 | 全部 selfKey 的情绪状态与里程碑计数 |
| D4 | 名称来源 | 用户 VRM 名 + 内置 i18n + Live2D i18n，未知回落 selfKey |
| D5 | 迁移 | 无，schema 65 不变 |

## 4. 非目标

- 不做关系合并/迁移向导；
- 不做形象管理器；
- 不改关系数值与里程碑算法；
- 不改 v5.14 FTS 检索。

## 5. 验收

- 接口返回当前形象与其他形象的等级、里程碑数；
- 当前形象无状态行时仍有默认行；
- 关系面板能看到多形象列表，当前形象高亮；
- `pnpm check`、`@wbfm/web test`、`pnpm selftest` 全绿。

## 6. 实施状态（2026-11-29）

- 接口、Hook、面板列表、i18n 已完成。
- 新增 2 个接口用例：多形象等级/里程碑、当前形象无状态行兜底。
- 已通过：`pnpm check`、`@wbfm/web test`（含新增 2 项）、`pnpm selftest`。
- 版本号未改，v5.14/v5.15/v5.16 代码均未提交、未打 tag。
