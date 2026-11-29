# v5.14 计划：翻记录更快、更准

> 主题：跨会话片段检索从纯 2-gram 升级为 FTS5 + 2-gram 混合
> 版本：v5.14.0（`LATEST_SCHEMA_VERSION` 64 → 65）
> 备份：schema 10 不变（FTS 是派生索引，不入档）
> 前置：v5.13.0 已发布，工作区干净

## 1. 现状与问题

v5.12 的「按需细看」按当前用户消息扫描最近 90 天、最多 600 条消息，对每条消息做 2-gram 重合度排序。

- 长会话用户会超过 600 条，更早的相关消息直接扫不到；
- 全表扫描 + 逐条 2-gram 计算，消息越多越慢；
- 字面 2-gram 对长句的局部短语不敏感，排序容易被高频双字词带偏。

## 2. 方案

### 2.1 消息 FTS5

新增 `messages_fts`（FTS5 `trigram` 分词）：

```sql
CREATE VIRTUAL TABLE messages_fts USING fts5(
  content,
  message_id UNINDEXED,
  tokenize = 'trigram'
);
```

- 用 `message_id` 关联 `messages.id`，避免依赖 rowid（VACUUM 后仍稳定）；
- 触发器维护：消息插入/内容更新/删除时同步；
- 迁移回填存量消息；
- 不写入备份，恢复消息时由触发器重建。

### 2.2 混合检索

`searchOperatorSnippets` 分两路：

1. **FTS 路**：查询去标点后长度 ≥3 时，生成 3-gram OR 查询，取 bm25 前 80 条候选；
2. **2-gram 保底**：查询过短（不足 2 个 2-gram）直接返回空；FTS 无候选/无有效重排结果时，回退到现有最近 600 条扫描。

两路候选都进入同一套 2-gram 重排、会话去重、`MIN_OVERLAP=2` 过滤与摘录渲染，保证 v5.12 的展示契约不变。

### 2.3 查询构造

`buildTrigramQuery(text, maxTerms=24)`：

- 去空白/标点/符号后小写；
- 长度 <3 返回 null；
- 滑动生成 3-gram，去重后最多 24 个，逐个用 FTS5 双引号转义，`OR` 连接；
- 空查询/纯标点返回 null，不执行 MATCH。

## 3. 决策

| # | 决策 | 结果 |
|---|---|---|
| D1 | 分词器 | `trigram`，支持无空格中文的 3 字以上子串 |
| D2 | 短查询 | 不足 2 个 2-gram 直接返回空（沿用 v5.12 最短查询限制） |
| D3 | 长查询 | 3-gram OR 召回，2-gram 重排 |
| D4 | 关联键 | `message_id`，不依赖 rowid |
| D5 | 索引归属 | 派生索引，不入备份；恢复消息自动重建 |
| D6 | 常量 | 新增 FTS 候选上限 80、查询 gram 上限 24 |
| D7 | 兼容 | 展示、预算、会话去重、关闭开关行为不变 |

## 4. 里程碑

| 里程碑 | 内容 | 交付 |
|---|---|---|
| M1 | 迁移 v065 + FTS 触发器/回填 | `v065-messages-fts.ts`、`runner.ts` |
| M2 | 3-gram 查询构造与导出 | `fts-tokenize.ts`、`index.ts` |
| M3 | 混合检索接线 | `operator-search.ts`、常量 |
| M4 | 测试与门禁 | 迁移/检索单测、`LATEST` 断言 65、`pnpm check`、selftest、eval:self |

## 5. 验收

- 3 字以上中文查询命中 FTS 候选，2 字查询仍走原路径；
- 消息新增/更新/删除后 FTS 立即可查；
- FTS 表缺失或无命中时自动回退 2-gram，不抛错；
- 现有 operator search 单测全绿；新增 FTS 维护与回退用例；
- `pnpm check`、`pnpm selftest`、`pnpm eval:self` 全绿。

## 6. 实施状态（2026-11-29）

- M1–M4 已完成：v065 迁移、trigram 查询构造、混合检索、FTS 维护与回退测试。
- 已通过：`pnpm check`、`@wbfm/database test`（370 项）、`@wbfm/core test`、`pnpm selftest`（15/15）、`pnpm eval:self`（14/14）。
- 版本号仍为 5.13.0，未打 tag；等确认收口后再升 5.14.0 并写发行说明。
- v5.21 集成排查补记：FTS 局部命中曾会跳过扫描，导致跨标点消息静默漏召回；现已改为两路并集并补回归用例，详见 [v5.21](../v5.21/README.md)。
- v5.21 另将索引迁移到 schema 66：external content + rowid，删除/更新不再按 message_id 全表扫描；`LATEST_SCHEMA_VERSION` 现为 66。

## 7. 非目标

- 不做向量检索或同义词扩展；
- 不改片段预算、来源展示与会话去重口径；
- 不改备份 schema；
- 不构建安装包、不打 tag（等版本收口）。
