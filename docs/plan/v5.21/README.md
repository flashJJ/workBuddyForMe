# v5.21 计划：跨版本集成排查与修复

> 主题：补 v5.11–v5.20 博客后，对检索、恢复与前端契约做一次集成性排查并修复确认问题
> 版本：v5.21.0（数据库迁移至 66：v065 消息 FTS、v066 external content + rowid）
> 备份：schema 10 不变

## 1. 背景

v5.14–v5.20 连续迭代后，缺少一轮跨版本集成核对。本次排查覆盖：

- 消息 FTS5 trigram 迁移与触发器；
- FTS + 2-gram 混合召回；
- 备份恢复预检与恢复后提示；
- 跨形象关系只读接口；
- 片段预览、会话深链与消息级跳转；
- 中英文案与既有测试。

## 2. 已修复问题

### 2.1 FTS 局部命中会吞掉扫描召回

原实现只有 FTS 结果为空时才回退 600 条扫描。FTS 只要在别处命中一条，扫描就跳过；而原文带标点、查询不带标点（或反过来）时，跨标点 3-gram 不是原文子串，最该命中的消息会被静默漏掉。

修复：

- `buildTrigramQuery` 同时保留「去标点串」与「原始串」切出的 3-gram；
- 两路改为并集：FTS 与扫描都跑，按消息 id 取分数更高的一条合并；
- 新增标点差异与单会话占满 FTS 候选的回归用例。

### 2.2 索引表或触发器缺失会让写入硬失败

迁移只跑一次，`messages_fts` 表被误删后触发器仍在，消息写入会直接报 `no such table`；检索侧只会降级，不会修复。

修复：`createDatabase` 迁移后调用 `ensureMessagesFts`，表或 `messages_fts_ai` 触发器缺失时重跑 v065（drop + 重建 + 回填，本身幂等）。新增启动自愈用例。

### 2.3 恢复完成提示被 VRM/自我提醒误触发

前端用 `warnings.some(w => w.includes('形象'))` 判断是否提示「情绪与关系按形象保存」；VRM 引用与「她的自我」提醒也含「形象」，几乎人人都会多弹一次。

修复：抽出 `hasAvatarOwnershipWarning`，只匹配归属文案独有的「情绪」；新增 4 条文案用例。

### 2.4 检索预览分不清「开关关闭」与「没翻到」

v5.18 计划把这一点列为问题，但实现只返回空数组。开关关闭时用户看到「这次没翻到相关片段」，会误以为历史里没有。

修复：

- API 返回 `{ snippets, disabled }`；
- 卡片新增「自我记忆已关闭」独立空态；
- 路由用例覆盖 `disabled: true`。

### 2.5 2 字查询没有任何提示

核心检索至少需要 3 个字（2 个 2-gram），2 字输入此前直接得到「没翻到」。

修复：卡片在输入不足 3 字时显示「至少输入 3 个字才能翻找」并禁用提交，不发请求。

### 2.6 FTS 候选被单个长会话占满

bm25 偏爱短文档，单个长会话可能占满 80 条候选；扫描并集只能补回最近 600 条内的其他会话，更早的会话仍会被挤出。

修复：FTS 召回改为分轮查询。每轮把已出现的会话排除后再取下一批，最多 3 轮，直到凑够目标会话数或结果不足一页。新增「旧会话超出扫描窗口、又被长会话挤出候选」的回归用例。

### 2.7 删除/更新触发器按 message_id 全表扫描

原 FTS 用 `message_id UNINDEXED` 列定位索引行；FTS5 无法给该列建索引，删除/更新只能全表扫描，删长会话会阻塞写事务。

修复：迁移到 schema 66，FTS 改为 external content + rowid：

- 索引不复制正文，查询按 `m.rowid = messages_fts.rowid` 回读 `messages.content`；
- 删除/更新触发器用 FTS5 `'delete'` 命令按 rowid 精确删除，单条 O(1)；
- 存量消息回填，启动自愈也改为重跑 v066。

注意：external content 依赖 `messages.rowid` 稳定。应用不对 `messages` 执行 VACUUM；若未来引入 VACUUM，需要先重建索引。

实测（2 万条消息索引）：批量删除 500 条约 1ms（旧实现约 833ms）；级联删除 9,950 条消息的会话约 36ms。

### 2.8 跨会话片段把助手旧回答带回 system

v5.12 的「她想起的片段」同时召回 user 与 assistant 消息。用户反驳某条规则后，规则本身已不再注入，但她上一轮复述该规则的助手消息仍会被检索命中，再次把关键词带回 system——表现为「已反驳却仍被引用」。

修复：检索只取 `m.role = 'user'`，FTS 与 2-gram 扫描两路一致；预览 API 与注入块共用同一实现，所见即所召回。负例用例：命中词只出现在助手消息时不召回。

## 3. 注意事项

- FTS 是派生索引，仍不入备份；恢复消息时由触发器重建。
- `messages` 表保持 TEXT 主键；后续若改成 INTEGER 主键或引入 VACUUM，需要同步评估本索引。

## 4. 验证

- `pnpm check` 通过；
- `pnpm --filter @wbfm/web test` 全绿；
- `pnpm --filter @wbfm/core test`、`pnpm --filter @wbfm/database test` 全绿（database 102 文件 / 373 用例）；
- `pnpm eval:search` 命中 6/6，p95 13.2ms（预算 300ms）。

## 5. 博客交付

- 补齐 v5.11–v5.20 共 19 篇博客：v5.11/v5.12/v5.13/v5.15/v5.16/v5.17/v5.18 各 2 篇，v5.14 3 篇，v5.19/v5.20 各 1 篇；
- 更新 `blog/README.md` 系列表与 `docs/roadmap/README.md` 博客列；
- v5.14 B02、v5.18 B01/B02 按修复后的真实实现回写。

## 6. 实施状态（2026-11-29）

- 2.1–2.8 已修复并补用例。
- 无遗留已知边界；schema 66 为最新版本。
- 迁移 v065 → v066 的存量回填、增删改触发器与批量删除均有用例；片段检索 E2E 在 schema 66 下复跑通过。
- 已提交：`c6f21ea2 feat(search): 消息 FTS 检索与片段回看 (v5.14-v5.21)`、`9573ecbe fix(search): FTS 分轮召回补齐旧会话 (v5.21)`。
- 版本号未改；v5.14–v5.21 均未打 tag。

## 7. 真机验证（2026-11-29）

在隔离数据目录启动 Electron 开发版（`WBFM_DATA_ROOT` / `WBFM_USER_DATA_DIR` 指向临时目录），写入两条会话与消息，逐项验证：

- 设置 → 搜索「自我」→「她想起的片段」可正常渲染；
- 输入「登录报错怎么修」→「翻一翻」返回片段（助手名、标题、时间、原文）；
- 点击「回到这段话」→ URL 带 `conversation` 与 `message` → 聊天页定位并高亮命中消息；
- 输入 2 字显示「至少输入 3 个字才能翻找」且按钮禁用；
- 关闭「自我记忆」后检索显示「「自我记忆」已关闭，她暂时翻不了旧对话」；
- 「情绪与关系」面板的「各形象的关系」正确列出当前形象与其他形象，并高亮「当前」。

真机发现的产品边界（未改）：未配置任何对话模型时，聊天页会用「还没有可用的对话模型」整块替换消息区；此时从片段跳回会话，存档消息不可见，需先开启演示模式或配置模型。属于既有产品行为，不在本轮改动范围内。

## 8. 自动化缺口与补齐

- 新增 [self-operator-search-v518.spec.ts](../../../tests/e2e/self-operator-search-v518.spec.ts)：真实发送消息 → 设置检索 → 消息级深链 → `data-highlighted` 断言，覆盖 v5.18–v5.20 的跨层链路。
- 新增 [relationship-avatars-list.test.tsx](../../../apps/web/src/features/settings/dialog/relationship-avatars-list.test.tsx)：当前高亮、名称回退与空列表。
- 新增 [backup-restore-section.test.tsx](../../../apps/web/src/features/settings/storage/backup/__tests__/backup-restore-section.test.tsx)：预检计数/警告展示、恢复后形象提示 toast、非归属提醒不误弹、不兼容禁用、加密归档密码补全。
- 列出的自动化缺口已全部补齐。
- 新增 E2E 已单独通过（`pnpm --filter @wbfm/web exec playwright test self-operator-search-v518.spec.ts`）；`pnpm check` 全绿。
