# v5.5 版本总结：信得过

> 版本：5.5.0（2026-11-27）
> 主题：**信得过**——对话内确认、变更可追溯、T2 扩展、冲突链与评测报表
> 状态：✅ 已发布（2026-11-27，tag `v5.5.0`，推工蜂；按小版本策略不构建安装包、不推 GitHub）
> 迁移：零迁移，`LATEST_SCHEMA_VERSION` 保持 60
> 方案：[README](./README.md) · [规格](./spec.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 发行说明：[v5.5.0-release-notes.md](../../roadmap/v5.5.0-release-notes.md)

## 1. 交付结论

v5.4 让记忆「记得准」，但用户仍然看不清它改了什么，也没法在对话里当场确认。v5.5 不开新战场，把 v5.3/v5.4 留下的四个用户侧口子收掉：

- **对话内确认**：done 之后旁路抽取的规则候选与 T1 复核，在本会话折叠卡片里就能处理；
- **变更可追溯**：记忆审计与工作区审计归一化为一条变更流，可回到来源消息或页面；
- **T2 真正覆盖高风险记忆变更**：硬约束与固定项只能提议，确认前不生效，到期一律拒绝；
- **冲突链可见**：同 `subjectKey` 的版本链在记忆行展开即可看到谁取代了谁；
- **真实模型评测可对照**：`--report` 双写 JSON/Markdown，mock 基线仍是 CI 阻断项。

关键取舍：**不扩展 SSE、不新增事件表、不放松信任边界**。对话卡片只读查询、操作复用既有接口；T2 只加生产者，不降低确认等级；版本链只读，回滚仍走既有手工编辑。

## 2. 功能清单

### S1 对话内确认（M1）

- `GET /api/memories/pending`：返回本会话未验证规则候选（`kind=rule`、`unverified`、`active`、来源会话匹配）与 T1 复核（`delete` / `correct` / `promote` / `refute`），各最多 3 条；
- T2（`bulk` / `import` / `constraint` / `pinned`）不进候选接口；
- 记忆抽取是 done 之后的旁路任务，因此不扩展 SSE：打开会话拉取、done 后 2s/8s 延迟刷新、窗口聚焦刷新；
- 聊天区折叠条「待确认记忆 N 项」，规则卡展示正文/证据/置信度，复核卡展示动作与目标；操作复用 `verify` 与 `reviews/[id]`；
- 操作后即时移除，失败保留并提示；刷新后由查询接口重建，不依赖 live 状态。

### S2 变更追溯（M2）

- `GET /api/memories/changes`：参数 `assistantId`、`since?`、`limit?`（默认 50，最大 200）、`source?=all|memory|workspace`；
- 记忆事件通过 `JOIN memories` 过滤 `scope='global' OR assistant_id=当前助手`；会话级记忆本版不进聚合，避免跨助手泄露；
- 排序：时间倒序；同一时刻先 memory 后 workspace，再按各自事件 id 倒序；
- 记忆工作区新增「最近变更」列表：记忆条目跳来源消息，工作区条目点击打开编辑器；
- 条目摘要：记忆取内容前 80 字，工作区取路径，无路径时取动作名。

### S3 T2 扩展（M3）

- `MemoryWorkspaceReviewAction` 增加 `constraint` / `pinned`；负载 schema 与判别联合类型；
- `requestConstraintChange` / `requestPinnedChange` 只创建复核项，`expiresAt = now + 168h`，永不自动；
- 约束确认后写 `constraint` 记忆（pinned、高重要性、`subjectKey` 走 v2.26 冲突逻辑）；
- 固定项只允许当前助手作用域的 `active` 记忆，确认后切换 `pinned` 并写 `pin`/`unpin` 审计；
- dreaming 新增 `propose_constraint` 动作；Agent 工具 `memory_propose_change` 只返回 `reviewId` / `expiresAt`；
- 统一 `WorkspaceT2Coordinator`：工作区 T2 与记忆 T2 共用 `owns/expire/apply`，到期统一 rejected；
- `POST /api/memories/workspace/reviews` 支持 constraint/pinned 负载，供内部与 dreaming 使用。

### S4 冲突链（M4）

- `listChainBySubjectKey` 按版本升序返回完整链（含 superseded，最多 50 条）；
- `GET /api/memories/[id]/chain`：无 `subjectKey` 返回单条，记忆不存在 404；
- 记忆行新增「版本链」展开：active 高亮、superseded 标注被谁取代、展示生效/失效时间；
- 只读，不提供链上直接回滚。

### S5 评测报表（M5）

- `pnpm eval:memory:task -- --report=PREFIX` 双写 `PREFIX.json` 与 `PREFIX.md`，保留 `--out`；
- 报告含模式、模型（`provider/modelId`）、助手、场景数、样本轮数、四项指标对照、逐场景结果与失败用例；
- 回答只保留 160 字摘要，不落完整回答与提示词；
- `--real` 不改变退出码判定，CI 仍以 mock 基线为准。

## 3. 关键设计

| 决策 | 取舍 |
|---|---|
| 对话卡片用查询而非 SSE | 抽取是 done 后旁路任务，扩展 SSE 收益低；查询可重建、失败可重试 |
| 变更流只聚合 global + 本助手 | 会话级记忆无助手列，宁可少展示也不跨助手泄露 |
| 同刻排序固定来源顺序 | 两表 id 不可比，先 memory 后 workspace 保证结果稳定可测 |
| T2 新增动作复用复核表 | `action` 为 TEXT，无需 DDL；负载独立 schema 校验 |
| 固定项只允许 active + 本助手 | 防止跨助手副作用；全局记忆仍可在面板手工治理 |
| 版本链只读 | 回滚需要用户明确编辑，不在链上提供一键回退 |
| 评测报告摘要化 | 报告可能被归档/分享，完整回答与提示词不落盘 |

## 4. 数据与兼容

- 零迁移：不新增表/列/索引，`LATEST_SCHEMA_VERSION` 保持 60；
- 复核动作枚举新增两个 TEXT 值，旧库与旧备份直接兼容；
- 旧备份恢复、旧库升级行为与 v5.4 等价；
- 新增只读接口不影响导出格式与 SSE 契约；
- `memory_propose_change` 是新增工具，旧助手白名单无需变更（未启用时不可调用）。

## 5. 验收结果

- `pnpm check` 全绿（typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 资产 / surfaces / E2E 隔离 / bug 回归 / 模式门禁）；
- `pnpm selftest` 全绿；
- 定向 E2E `memory-v55.spec.ts` 5/5：待确认接口排除 T2、变更追溯、T2 约束确认/拒绝、版本链与 404；
- 定向测试：database 记忆链/事件、core 记忆/工作区/工具 129 例、web 记忆 33 例、shared i18n 对照、eval 报表 23 例；
- 零迁移回归：迁移与备份相关测试全绿，旧库/旧备份无需转换。

## 6. 已知限制

- 对话卡片只承接 T1；约束/固定项等 T2 仍需在记忆面板复核队列确认；
- 变更流不含会话级记忆（无助手列），来源查看仍走规则/事实行的来源跳转；
- T2 固定项只支持当前助手作用域，全局记忆不开放 Agent 提议；
- 版本链只读，不提供链上回滚或跨 `subjectKey` 合并视图；
- 真实模型评测只做对照报告，不进入 CI 基线。
