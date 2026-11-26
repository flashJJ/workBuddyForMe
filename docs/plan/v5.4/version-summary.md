# v5.4 版本总结：记得准

> 版本：5.4.0（2026-11-26）
> 主题：**记得准**——规则与证据、任务级记忆评测、工作区收口
> 状态：✅ 已发布（2026-11-26，tag `v5.4.0`，推工蜂；按小版本策略不构建安装包、不推 GitHub）
> 迁移：v060（记忆验证三列 + 索引），`LATEST_SCHEMA_VERSION` 59 → 60
> 方案：[README](./README.md) · [规格](./spec.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 发行说明：[v5.4.0-release-notes.md](../../roadmap/v5.4.0-release-notes.md)

## 1. 交付结论

v5.3 让 Agent「会记事」，但记下来的东西是不是对的、能不能复用、用户能不能看懂它改了什么，仍然没有答案。v5.4 不开新战场，把 v5.3 留下的四类债务收掉：

- **规则成为一等记忆**：新增 `rule` 类型与 `verification_status / evidence_json / verified_at` 三列；未验证规则不进入系统提示，确认后才参与召回；
- **任务级评测**：从「检索命中」推进到「同类任务在冷启动会话里是否做得更好」，mock 离线可跑、进 CI 基线；
- **工作区治理闭环**：diff、四档可配限额、版本/事件真实裁剪、Markdown 单文件与 zip 导入；
- **T2 真正有生产者**：批量合并与跨助手导入永不自动，确认前不落盘，到期一律拒绝。

关键取舍：**不放松已有信任边界**。规则证据由来源消息自动补全，不信任模型给出的假 ID；T2 只扩生产者，不降低确认等级；导入走同一写入服务，配额、版本与审计全部复用。

## 2. 功能清单

### S1 规则记忆

- `MEMORY_KINDS` 增加 `rule`；新增 `MEMORY_VERIFICATION_STATUSES`（unverified/confirmed/refuted）与 `MemoryEvidence`；
- 迁移 v060 纯加法三列 + `idx_memories_verification`；旧库与旧备份缺列时默认 `unverified`；
- 用户手工创建的规则默认 `confirmed` 并写 `verifiedAt`；抽取/dreaming 产出的规则默认 `unverified`；
- 抽取提示词增加规则/陷阱/可复用步骤类别；规则必须有证据，无证据自动用来源消息补齐，仍无证据则降级为 `fact`；
- 召回门控：只有 `confirmed` 规则进入 scored / neighbors / pinned 三个通道；显式搜索与面板列表不受影响；
- 系统提示新增「已验证规则」分区，注入顺序为 硬约束 → 已验证规则 → 工作区 → 事实 → 摘要 → 记忆；
- 记忆面板增加规则筛选、验证徽标与确认/反驳；统计卡增加规则总数、已验证数与验证率；召回 trace 记录 `verifiedRules`。

### S2 T2 确认链路

- `MemoryWorkspaceReviewAction` 增加 `import`；新增 `workspaceBulkMergeSchema` 与 `workspaceCrossImportSchema`；
- `requestBulkMerge`（≥3 页）与 `requestCrossImport`（源助手 → 当前助手）只创建复核项，`expiresAt = now + 168h`；
- T2 永不自动通过；到期一律标记 `rejected` 并写审计；确认后才应用负载；
- 批量合并把内容写入目标页并归档其余来源；跨助手导入按目标助手 `write` 复制，保留版本与 `workspace_import_cross` 来源审计；
- 设置页新增两个入口与选择对话框；复核队列展示 T2 徽标，通过前必须二次确认。

### S3 版本 diff 与可配限额

- 后端逐行 diff 纯函数（LCS）：输出上限 400 行、输入上限 1000 行，超限标记 `truncated`；
- `workspace-service.diff()` 与 `GET /api/memories/workspace/diff`；历史面板增加「对比」与 diff 对话框；
- 新增四个设置项：单文件 4KB–256KB（默认 64KB）、单助手总量 64KB–8MB（默认 2MB）、文件数 20–1000（默认 200）、每页版本保留 10–200（默认 50）；
- 写入每次读取设置，超限提示当前值/上限/建议；版本在写入后按节点裁剪，事件按助手保留 1000 条，并在启动时统一清理；
- 设置页工作区面板增加四个限额输入，失焦时校验后保存。

### S4 Markdown 导入

- 单文件 `.md` 或 zip；zip 内忽略目录与非 `.md`；单次最多 200 个文件；
- 文件名 slug 化（小写、非 `[a-z0-9_-]` 转 `-`、去首尾、最长 32）；目标 `topics/` 或 `wiki/`；
- 冲突默认 `new`（生成 `-2`、`-3` 后缀）；`overwrite` 必须 `confirmOverwrite=true`，否则 409；
- 导入走同一写入服务：路径、配额、版本、审计全部生效，并额外记录 `workspace_import_markdown` 摘要事件；
- 工作区工具栏新增「导入」入口，覆盖前二次确认，完成后反馈新增/跳过数量。

### S5 任务级记忆评测

- 新增 `scripts/eval/memory-task-golden.json`：2 个场景（部署顺序、接口改动），各 3 轮「犯错 → 写入规则 → 冷启动复用」；
- 新增 mock `[eval-task]` 探针：按 system 中是否出现规则要点返回确定性正确/错误回答；
- `scripts/eval/eval-memory-task.mjs`：默认准备 mock 栈，先关记忆跑对照，再开记忆跑基线；指标为任务成功率、规则复用率、重复错误率与 token；
- 退出码 0 达标 / 1 低于基线 / 2 基础设施错误；`--out` 输出 JSON，`--reset` 重建 mock 数据根，`--real` 抽样不作为 CI 阻断；
- `pnpm eval:memory:task` 一键运行；指标聚合与阈值判定抽为纯函数并纳入 `pnpm test:eval`。

## 3. 关键设计

| 决策 | 取舍 |
|---|---|
| 规则必须有证据 | 不信任模型自报的 messageId；能用来源消息补齐就补齐，补不齐降级为 fact |
| 未验证不注入 | 规则噪声不污染系统提示；需要时用户在面板确认，显式搜索仍可见 |
| T2 到期拒绝 | 高风险动作宁可失效，也不在无人确认时自动落盘 |
| 导入覆盖需确认 | 默认新建副本；覆盖写新版本、旧版本保留在历史里 |
| diff 后端计算 | 前端只渲染，单页 ≤64KB；不做跨页 diff 与三方合并 |
| 评测只测任务效果 | 指标看冷启动会话是否复用规则，而不是召回条数 |

## 4. 数据与兼容

- v060 迁移纯加法：`verification_status` 默认 `unverified`、`evidence_json` / `verified_at` 为 null；旧库升级后行为与 v5.3 等价；
- 备份 `memories.json` 自动携带三列；旧备份恢复时补默认值，不阻断其他轨；
- 工作区表结构不变，限额来自设置；复核动作枚举新增 `import`，旧数据不受影响；
- 手工创建接口新增可选 `subjectKey`，供脚本/评测识别与清理自建记忆；不影响 UI。

## 5. 验收结果

- `pnpm check` 全绿（typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 资产 / surfaces / E2E 隔离 / bug 回归 / 模式门禁）；
- `pnpm selftest` 全绿；
- 定向 E2E 4/4：规则确认 → 冷启动复用（含反驳后停止召回）、版本 diff + 限额 + 导入、T2 批量合并/跨助手导入、设置页 diff 对话框；
- 迁移与备份回归：v060 新库/旧库/幂等、旧备份默认 unverified、新备份三列、增量过滤；
- 任务级评测实测：关闭记忆对照 成功率 0% / 复用 0% / 重复错误 100%；开启记忆 100% / 100% / 0%，基线 PASS；
- 定向测试：database 迁移与仓储、core 规则/召回/工作区/备份、shared i18n 35 例、web 记忆 19 例、eval 报告 19 例。

## 6. 已知限制

- 规则确认/反驳只有记忆面板与 API，未做对话内确认；
- 任务级评测的 mock 回答由 `[eval-task]` 探针驱动，真实模型只做抽样对照，不进 CI 基线；
- 导入只支持 `.md` 与 zip，不做双向同步、文件监听或外部编辑器实时协作；
- diff 只支持单页两版本，不做跨页/三方合并；
- T2 首批只有批量合并与跨助手导入，约束与固定项编辑仍只允许用户手动。
