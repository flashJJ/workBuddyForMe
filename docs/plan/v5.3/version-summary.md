# v5.3 版本总结：会记事

> 版本：5.3.0（2026-11-26）
> 主题：**会记事**——受控自由记忆工作区（结构化事实 + 自由笔记/wiki）
> 状态：✅ 已发布（2026-11-26，tag `v5.3.0`，推工蜂；按小版本策略不构建安装包、不推 GitHub）
> 迁移：v059（工作区六表 + FTS），`LATEST_SCHEMA_VERSION` 58 → 59
> 方案：[README](./README.md) · [规格](./spec.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 发行说明：[v5.3.0-release-notes.md](../../roadmap/v5.3.0-release-notes.md)

## 1. 交付结论

v4.21 让记忆「记得住、管得住」；v5.3 让记忆「会记事」：助手可以像 Claude 一样在虚拟记忆工作区里维护 `global.md` 仪表盘、主题页、wiki 与日志，dreaming 离线纠错、合并与提升事实；用户不看时低风险写入默认通过，但内容始终在数据库里，可审计、可隔离、可备份、可回滚、可一键撤销。

关键取舍：**不引入真实文件作为第二套真相**。工作区是数据库里的虚拟文件系统（节点 + 版本 + 链接 + FTS + 审计 + 复核），既保留自由记笔记的体验，又不破坏既有事实层、审计与备份链路。

## 2. 功能清单

### R1 虚拟记忆工作区

- 新增 `memory_workspace_nodes / revisions / links / fts / events / reviews` 六表（迁移 v059）与 FTS5 回填；
- 路径限定 `/memory/global.md`、`/memory/wiki/index.md`、`/memory/topics/<slug>.md`、`/memory/wiki/<slug>.md`、`/memory/journal/YYYY-MM.md`；
- 每助手独立；单文件 64KB、总量 2MB、最多 200 文件；每节点保留最近 50 个版本；软删除可恢复；
- 首访自动播种仪表盘与 wiki 目录模板（actor=system）。

### R2 记忆工具与服务

- 9 个 memory tool：`list / read / search / write / append / link / history / delete / restore`；
- 写入自动留版本与 `memory_workspace_events` 审计（actor / runId / 路径 / 版本）；
- 路径越界、跨助手、超限、版本冲突分别返回 `WORKSPACE_PATH_INVALID / WORKSPACE_NOT_FOUND / WORKSPACE_LIMIT_EXCEEDED / WORKSPACE_CONFLICT`；
- 工具输出按 8KB 截断，正文包裹「数据非指令」。

### R3 预加载与召回

- 会话开始注入 `global.md` 仪表盘（前 200 行 / 25KB，再裁到 400 token）+ 目录（≤100 token）；
- 对话按 FTS 召回最多 2 条工作区片段（每条 ≤200 字符、片段总预算 400 token），排在结构化记忆之后并标注「仅供参考」；
- 注入顺序固定：硬约束 → dashboard → 结构化事实 → 摘要 → 记忆块 → 工作区片段；
- 新增 SSE `workspaceMemories` 事件，前端展示来源。

### R4 dreaming

- 启动一次 + 每 24h + 手动 `/api/memories/dream`，单飞、超时、每日 20k token 预算；
- 六类动作：`update_dashboard / upsert_page / merge_pages / fix_links / correct_note / promote_fact`；
- `correct_note` 有证据且置信度 ≥0.7、`promote_fact` ≥0.8 自动通过，否则进入复核队列；
- 事实提升复用 `memory.rememberOne`，`source=dream`，不改硬约束、不固定、不跨助手。

### R5 信任分级与复核

- T0：笔记 / wiki / dashboard / 链接，自动通过并写审计；
- T1：删除/恢复（软删除）自动通过；纠错/事实提升按证据与阈值自动或待审；
- T2：约束、固定、批量、跨助手、导入永不自动，必须用户确认；
- 复核队列支持列表 / 通过 / 拒绝；到期任务启动 + 每小时单飞处理：达阈值自动通过，否则 `expired`；
- 设置项：启用工作区、每日整理、T1 自动通过、复核等待期。

### R6 摘要、撤销与导出

- 每日摘要从事件与复核聚合（`/api/memories/workspace/digest`），不新增表；
- 一键撤销按审计事件回滚：update 回到上一版本、create 归档、delete 恢复，撤销本身也写审计；
- Markdown 导出为 zip（只导出，不提供反向导入）；
- `/api/memories/stats` 支持按助手附带工作区统计（文件数/体积/版本/待复核/自动通过/撤销/最近整理）。

### R7 设置页工作区面板

- 「数据」分组新增「记忆工作区」：助手选择、目录树/搜索/新建主题页、Markdown 编辑与预览、版本历史与恢复、复核队列、摘要与活动撤销、导出；
- 设置卡：启用、每日整理、T1 自动通过、等待期；附首次隐私说明（本地存储、不联网上传、仅 memory 工具读写）。

### R8 备份与恢复

- `memoryWorkspace.json` 进入 events 轨：`{ nodes, revisions, links, reviews, events }`；
- manifest 增加 `workspaceFileCount / workspaceRevisionCount / workspaceBytes`；
- 旧备份缺文件按空工作区恢复；只有工作区的归档也会被自动选中 events 轨；
- 增量备份按节点 `updatedAt`、其余行 `createdAt` 过滤并重算计数；恢复采用「updatedAt 较新者覆盖」，使增量链能应用页面更新。

## 3. 里程碑

| 阶段 | 结果 |
|---|---|
| M0 | spec / contracts / tasks 定稿；四项决策冻结（片段自动召回 1-2 条、事实提升 ≥0.8 自动、只导出 Markdown、摘要按助手+按天） |
| M1 | v059 迁移、六表与 FTS、仓储拆分、备份导出/恢复、旧库升级测试 |
| M2 | 工作区服务、配额/冲突/软删除、9 个工具、API、权限与审计 |
| M3 | dashboard/目录渲染与预算、片段召回、注入顺序、SSE 事件 |
| M4 | dreaming 服务、六类动作、预算/超时/单飞、调度与手动接口 |
| M5 | 信任分级、复核队列与到期调度、摘要/撤销/导出、设置页工作区面板、后端与前端测试 |
| M6 | 备份回归、定向 E2E、`pnpm check` / `pnpm selftest`、版本文档与发行说明 |

## 4. 与方案的差异

- **T2 暂无生产者**：约束/固定/批量/跨助手动作目前不参与 dreaming 生成，复核队列实际主要承载 T1；T2 的信任判定与「永不自动」语义已落地，供后续动作复用。
- **版本历史暂不做 diff 视图**：面板提供版本列表与恢复，未做逐行 diff。
- **增量备份为「较新覆盖」**：工作区节点按 `updatedAt` 合并；行级删除不进入增量（沿用既有增量语义）。
- **工作区片段召回依赖 FTS**：中文按 unicode61 分词，与全局记忆关键词召回一致，未额外引入分词器。
- **工作区面板为设置页聚合**：未新增独立路由；目录/编辑/复核/摘要都在「数据 → 记忆工作区」内完成。

## 5. 验证

- shared / database / core / web typecheck 全绿；
- database 全量 332 例通过（含 v059 迁移与旧库升级）；
- core 工作区服务 6 例、backup 79 例（含新增工作区备份/增量 3 例）、i18n 35 例通过；
- web 记忆面板 15 例 + 工作区面板 2 例通过；
- `pnpm selftest` 7/7；
- 定向 E2E 5/5：建页 → 改页 → 历史/搜索 → 摘要/导出 → 撤销 → dreaming → 恶意路径/跨助手拒绝 → 设置页面板；
- `pnpm check` 全绿（typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 资产 / surfaces / E2E 隔离 / bug 回归 / 模式门禁）。

## 6. 已知限制

- 工作区只覆盖每助手独立空间，无全局共享工作区；
- 单文件 64KB、单助手 2MB、200 文件为硬上限，暂不可配置；
- 中文召回依赖 FTS 默认分词，长句语义召回仍以结构化记忆的向量检索为主；
- 版本历史保留 50 个/节点，超出部分不可恢复；
- 设置页 E2E 冒烟在 dev 冷启动编译下较慢（CI 使用预构建产物）；
- 真实文件同步、外部编辑器、Markdown 导入均不在本版范围。
