# v7.52–v7.54 收敛审计：语境、能力与绑定事实源

> 日期：2026-12-27 ｜ 状态：**审计与版本规划完成（待开工，不改代码）**。
> 范围：知识库绑定、项目上下文、助手/角色卡、桌宠私聊、任务、会议、工作流/协作节点、能力视图、备份恢复与 Web 展示口径。
> 结论：**保留消费方各自持有绑定字段（不建中心化反向表），但必须抽唯一解析规则、统一语境契约、补齐引用生命周期**；按内容拆为三个连续收敛版本：**v7.52 → v7.53 → v7.54**。

## 1. 审计结论总表

| 编号 | 分歧 / 问题 | 证据位置 | 风险 | 收敛版本 |
|---|---|---|---|---|
| A-01 | **桌宠私聊投影滞后**：`toPetChatAssistant` 只在 `turn-context-assembly` 应用；`runIntentStage` 与 `runAlwaysRetrieval` 仍使用未投影的 `effectiveAssistant`，助手绑定知识库 + `retrieveAlways` + `memoryEnabled` 时私聊仍可能触发 RAG 检索/注入引用与记忆意图，违背 v6.3「私聊不绑知识库、不召回工作记忆」 | `packages/core/src/chat/context/pet/pet-chat.ts`、`packages/core/src/chat/orchestrator/chat-orchestrator.ts`、`packages/core/src/chat/context/turn-context-assembly.ts`、`packages/core/src/chat/turns/retrieve-turn.ts` | 高：私聊语境越界、隐私与行为回归 | **v7.52** |
| A-02 | **有效知识库解析重复实现 + UI 三套口径**：core `resolveProjectContext`（项目 ∪ 助手、去重、过滤悬空）与 Web `buildProjectContextSummary` 各写一份；顶栏 `CapabilitySummary` 又直接用原始 `assistant.knowledgeBaseIds.length`（不过滤已删库、不合并项目），项目概览只展示项目绑定 | `packages/core/src/chat/context/project/project-context.ts`、`apps/web/src/features/projects/grouping.ts`、`apps/web/src/features/chat/page/header/header-parts.tsx`、`apps/web/src/features/projects/project-overview-dialog.tsx` | 高：展示与运行不一致，规则未来易漂移 | **v7.52** |
| A-03 | **任务链路知识库未接线**：`resolveTaskLaunchArtifacts` 按助手编译能力视图，但 `taskRunner.start` 未传 `knowledgeBaseIds` / `retrieve`；助手启用 `knowledge_search` 时任务侧工具可用但知识库集合恒为空、检索空转；项目知识库/项目约定也不参与任务启动 | `apps/web/src/lib/server/task-launcher.ts`、`apps/web/src/app/api/tasks/[id]/events/route.ts`、`packages/core/src/agent/task-loop-runtime.ts` | 高：任务能力与聊天能力同源承诺失效 | **v7.53** |
| B-01 | **能力视图与指纹覆盖不全**：`assistantCapabilityOf` / `compileSessionCapabilityView` 只纳入 `enabledTools`、`memoryEnabled`；`sourceFingerprint` 不包含 `knowledgeBaseIds`、`modelId` / 备用模型、技能名单（技能工具合并后进 enabledTools，但技能身份/无工具技能不进指纹）；与「助手知识库等为能力配置源」口径不一致 | `packages/core/src/tools/capability-view/index.ts`、`packages/core/src/chat/context/assembly/prompt.ts` | 中高：任务冻结快照/审计无法反映真实能力来源变化 | **v7.53** |
| B-02 | **默认助手解析重复且一份是死代码**：core `resolveProjectDefaultAssistantId` 仅被测试引用；Web `newChatInProject` 内联同一判断 | `packages/core/src/chat/context/project/project-context.ts`、`apps/web/src/features/chat/page/workspace/use-chat-workspace-actions.ts` | 中：两份规则未来可能漂移 | **v7.52** |
| B-03 | **模型解析展示口径不一致**：聊天走 `resolveChatTarget(deps, assistant, conversation.modelId)`（含会话级覆盖与备用链）；任务 `resolveChatTarget(..., assistant)` 不读会话模型覆盖；顶栏 `CapabilitySummary` 显示原始 `assistant.modelId` 而非生效目标 | `packages/core/src/chat/turns/chat-pre-turn.ts`、`apps/web/src/lib/server/task-launcher.ts`、`apps/web/src/features/chat/page/header/header-parts.tsx` | 中高：不同入口同一会话跑在不同模型、展示与运行不符 | **v7.53** |
| B-04 | **多语境边界未成契约矩阵**：工作会话（项目 ∪ 助手 + 项目约定 + 工作目录）、桌宠私聊（窄工具、无 KB/记忆/技能）、任务（显式 workspacePath、能力快照冻结）、会议（独立单 KB 授权 + 版本）、工作流/协作（节点 `knowledgeBaseIds` 覆盖、子任务单库覆盖）各自为政，缺少一份可测试的「会话类型 × 语境输入」矩阵 | `docs/plan/v6.3` 私聊边界、`packages/core/src/meeting/knowledge/grant-service.ts`、`packages/core/src/agents/protocol/executor-adapter.ts`、`apps/web/src/features/tasks/task-start-form.tsx` | 中高：后续加能力继续分叉、验收无统一口径 | **v7.53** |
| C-01 | **知识库删除不清理引用**：`knowledge-service.delete` 只清向量/FTS/库与文档级联，不清 `assistants.knowledge_base_ids`、`projects.knowledge_base_ids`、工作流节点 `knowledgeBaseIds`、会议 grant；运行时解析过滤只覆盖部分路径 | `packages/core/src/services/knowledge/knowledge-service.ts`、`packages/database/src/migrations/v075-projects.ts`、`packages/core/src/meeting/knowledge/grant-service.ts` | 高：悬空 ID 扩散、编辑表单报错、展示计数错误 | **v7.54** |
| C-02 | **悬空知识库策略四种不一致**：助手写入校验缺失 ID 抛 422（`validateBindings`）；项目写入静默过滤缺失 ID（`filterKnowledgeIds`）；项目备份恢复原样写入 `knowledgeBaseIds`（不校验）；运行时不同入口有的过滤有的直接计数/传递 | `packages/core/src/services/assistant/assistant-service.ts`、`packages/core/src/services/assistant/service/project-service.ts`、`packages/core/src/backup/restore/restore-projects.ts` | 高：同一操作不同结果，备份恢复后脏数据回流 | **v7.54** |
| C-03 | **引用清理先例不统一**：角色卡删除会清空 `assistants.card_id`，模型删除有引用清理；知识库删除没有同等清理；助手删除后 `projects.default_assistant_id` 无清理（仅 UI 容错回落） | `packages/core/src/services/assistant/character-card-service.ts`、`packages/core/src/services/provider/model-service.ts`、`packages/core/src/services/assistant/assistant-service.ts` | 中高：生命周期规则不可预期，遗留脏引用 | **v7.54** |
| C-04 | **备份恢复口径未对齐**：项目备份 schema 16 导出 `knowledgeBaseIds` 并在 `restore-projects.ts` 原样写回；恢复环境缺少对应用库时不会归一化；工作目录已按 v7.42 明确不导出/不恢复，知识库绑定需明确恢复归一策略 | `packages/core/src/backup/restore/restore-projects.ts`、`packages/core/src/backup/__tests__/project-backup.test.ts` | 中：恢复后静默悬空或 UI 计数错误 | **v7.54** |

## 2. 意图边界（不收敛、但必须写进契约矩阵）

- **会议知识库**是会议级授权（`meeting_knowledge_grants.knowledge_base_id` + `enabled` + `grant_version`），不是助手/项目绑定；不应合并成同一字段，但必须明确「会议忽略助手/项目绑定，只认会议授权」并在矩阵中测试。
- **工作流/协作节点覆盖**（节点 `knowledgeBaseIds`、子任务 `knowledgeBaseId`）是有意的单次运行覆盖；保留，但需要统一悬空处理与来源展示。
- **桌宠私聊**保留独立语境（宠物提示词、仅宠物工具、无工作知识库/记忆/技能）；要修的是投影时机，不是取消私聊语境。
- **任务工作目录**由任务表单显式填写并走 `resolveWorkspacePath`（v7.42 起），不因项目绑定自动获得写权限；任务是否继承项目知识库/约定在 v7.53 明确成契约。
- **不建中心化 `knowledge_base_bindings` 反向表**：绑定仍由助手/项目各自持有 JSON 字段，单作用域内唯一；中心化会牵动备份、原子更新与权限边界，收益不足。

## 3. 版本拆分与顺序

| 版本 | 主题 | 覆盖审计项 | 来源候选 | 依赖 |
|---|---|---|---|---|
| [v7.52](plan/v7.52/README.md) | 有效语境同源：有效知识库/项目上下文单一解析 + 桌宠投影前移 + UI 展示同源 | A-01、A-02、B-02 | [候选 44](scheduled/v7.52-44-effective-context-convergence.md) | 无，先行 |
| [v7.53](plan/v7.53/README.md) | 能力与多语境契约：能力视图/指纹补全 + 任务知识库与模型接线 + 会话类型语境矩阵 | A-03、B-01、B-03、B-04 | [候选 45](scheduled/v7.53-45-capability-context-contract.md) | 依赖 v7.52 的统一解析结果 |
| [v7.54](plan/v7.54/README.md) | 绑定生命周期与引用完整性：删除清理、悬空策略、备份恢复归一 | C-01、C-02、C-03、C-04 | [候选 46](scheduled/v7.54-46-binding-lifecycle-convergence.md) | 依赖 v7.52/v7.53 的读写路径收敛 |

> 若 v7.53 实现时任务/工作流接线超出一个版本，可将其拆为「v7.53 能力视图」与「v7.54 多语境接线」，生命周期收敛顺延为 v7.55；版本编号以开工时 matrix/索引为准。

## 4. 收敛原则与验收总目标

1. **同一规则只实现一次**：有效知识库、项目上下文、会话投影、能力指纹各只有一个纯函数入口，core 与 web 共用或由同一导出包提供。
2. **写入硬校验、删除做清理、读取容错、恢复归一**：四条生命周期规则对所有绑定字段一致。
3. **意图差异显式化**：桌宠、任务、会议、工作流/协作的差异写进测试锁定的语境矩阵，不再靠分散注释推断。
4. **每版独立门禁**：全量 `pnpm test`、`pnpm check`、knowledge/doc-links；涉及桌宠/任务/项目链路的回归用例必须覆盖「同一组助手+项目绑定在 work / pet / task 下结果符合矩阵」。
