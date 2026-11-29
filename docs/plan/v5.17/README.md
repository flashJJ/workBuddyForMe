# v5.17 计划：检索质量与性能评测

> 主题：给 v5.14 的 FTS + 2-gram 混合检索补可重复评测与恢复回归
> 版本：v5.17.0（无数据库迁移，`LATEST_SCHEMA_VERSION` 保持 65）
> 备份：schema 10 不变

## 1. 要解决的问题

v5.14 把跨会话检索升级为 FTS + 2-gram，但只有单测：

- 没有大样本下的命中率/延迟基线；
- 没有验证「超过 600 条扫描上限的旧消息」在真实数据规模下仍能召回；
- 没有验证备份恢复后 `messages_fts` 是否能随消息写入重建。

## 2. 方案

### 2.1 本地评测脚本

新增 `scripts/eval/eval-operator-search.mjs`：

- 内存 SQLite 造 5,000 条近期消息 + 4 条目标消息（其中 3 条在扫描上限之外）；
- 5 个查询：3 个 FTS 命中、1 个 FTS 3-gram 不连续但 2-gram 可命中的回退、1 个负例；
- 每个查询跑 3 次取中位数，汇总 p95；
- 预算：p95 ≤ 300ms；命中率必须 5/5，负例必须 0 结果；
- 退出码：基础设施错误 2，质量/性能不达标 1，通过 0。

新增根脚本：

```json
"eval:search": "pnpm --filter @wbfm/database build && pnpm --filter @wbfm/core build && node scripts/eval/eval-operator-search.mjs"
```

### 2.2 恢复回归

新增 `restore-messages-fts.test.ts`：

- 源库写入一条「部署失败后回滚」消息；
- 导出 conversations 轨、恢复到目标库；
- 断言目标库 `messages_fts MATCH "部署失败"` 能查到恢复的消息。

## 3. 决策

| # | 决策 | 结果 |
|---|---|---|
| D1 | 评测位置 | 独立 Node 脚本，走 core/database dist，不启动 Web 服务 |
| D2 | 数据规模 | 5,000 条近期消息 + 4 条目标；目标多数在 600 条扫描上限之外 |
| D3 | 回退用例 | 用「缓存问题报错」对「缓存报错」，3-gram 不连续、2-gram 可命中 |
| D4 | 性能预算 | p95 ≤ 300ms（当前实测约 3ms，留足余量） |
| D5 | 迁移 | 无，schema 65 不变 |

## 4. 非目标

- 不做向量检索或同义词扩展；
- 不把评测接入 CI 必过门禁（先作为本地命令）；
- 不改检索算法与预算；
- 不改备份格式。

## 5. 验收

- `pnpm eval:search` 命中 5/5、负例 0、p95 ≤ 300ms；
- 备份恢复后的消息可被 `messages_fts` 检索；
- `pnpm check`、新增恢复用例全绿。

## 6. 实施状态（2026-11-29）

- 评测脚本、`eval:search` 脚本、恢复回归用例已完成。
- 实测：命中 5/5，p95 2.9ms。
- 已通过：`pnpm eval:search`、`restore-messages-fts.test.ts`、`pnpm check`。
- 版本号未改；v5.14–v5.17 代码均未提交、未打 tag。
