# v7.52–v7.55 收敛审计：语境、能力、全局默认层与绑定事实源

> 日期：2026-12-27 ｜ 状态：**审计与版本规划完成（待开工，不改代码）**。
> 范围：知识库绑定、项目上下文、助手/角色卡、桌宠私聊、任务、会议、工作流/协作节点、技能/MCP/工具作用域、全局默认能力、能力视图、备份恢复与 Web 展示口径。
> 结论：**保留消费方各自持有绑定字段（不建中心化反向表），但必须抽唯一解析规则、补齐全局默认层与显式继承三态、统一语境契约与有效能力视图、补齐引用生命周期**；按内容拆为四个连续收敛版本：**v7.52 → v7.53 → v7.54 → v7.55**。
> 关联竞品调研：[Grok Bot / OpenAI Dots 交互层结构调研与借鉴](./competitor-interaction-layer-2026-12.md)。

## 1. 审计结论总表

| 编号 | 分歧 / 问题 | 证据位置 | 风险 | 收敛版本 |
|---|---|---|---|---|
| A-01 | **桌宠私聊投影滞后**：`toPetChatAssistant` 只在 `turn-context-assembly` 应用；`runIntentStage` 与 `runAlwaysRetrieval` 仍使用未投影的 `effectiveAssistant`，助手绑定知识库 + `retrieveAlways` + `memoryEnabled` 时私聊仍可能触发 RAG 检索/注入引用与记忆意图，违背 v6.3「私聊不绑知识库、不召回工作记忆」 | `packages/core/src/chat/context/pet/pet-chat.ts`、`packages/core/src/chat/orchestrator/chat-orchestrator.ts`、`packages/core/src/chat/context/turn-context-assembly.ts`、`packages/core/src/chat/turns/retrieve-turn.ts` | 高：私聊语境越界、隐私与行为回归 | **v7.52** |
| A-02 | **有效知识库解析重复实现 + UI 三套口径**：core `resolveProjectContext`（项目 ∪ 助手、去重、过滤悬空）与 Web `buildProjectContextSummary` 各写一份；顶栏 `CapabilitySummary` 又直接用原始 `assistant.knowledgeBaseIds.length`（不过滤已删库、不合并项目），项目概览只展示项目绑定 | `packages/core/src/chat/context/project/project-context.ts`、`apps/web/src/features/projects/grouping.ts`、`apps/web/src/features/chat/page/header/header-parts.tsx`、`apps/web/src/features/projects/project-overview-dialog.tsx` | 高：展示与运行不一致，规则未来易漂移 | **v7.52** |
| A-03 | **任务链路知识库未接线**：`resolveTaskLaunchArtifacts` 按助手编译能力视图，但 `taskRunner.start` 未传 `knowledgeBaseIds` / `retrieve`；助手启用 `knowledge_search` 时任务侧工具可用但知识库集合恒为空、检索空转；项目知识库/项目约定也不参与任务启动 | `apps/web/src/lib/server/task-launcher.ts`、`apps/web/src/app/api/tasks/[id]/events/route.ts`、`packages/core/src/agent/task-loop-runtime.ts` | 高：任务能力与聊天能力同源承诺失效 | **v7.54** |
| B-01 | **能力视图与指纹覆盖不全**：`assistantCapabilityOf` / `compileSessionCapabilityView` 只纳入 `enabledTools`、`memoryEnabled`；`sourceFingerprint` 不包含有效知识库集合、模型/备用模型标识、技能身份（技能工具合并后进 enabledTools，但技能身份/无工具技能不进指纹）；与「助手知识库等为能力配置源」口径不一致 | `packages/core/src/tools/capability-view/index.ts`、`packages/core/src/chat/context/assembly/prompt.ts` | 中高：任务冻结快照/审计无法反映真实能力来源变化 | **v7.53** |
| B-02 | **默认助手解析重复且一份是死代码**：core `resolveProjectDefaultAssistantId` 仅被测试引用；Web `newChatInProject` 内联同一判断 | `packages/core/src/chat/context/project/project-context.ts`、`apps/web/src/features/chat/page/workspace/use-chat-workspace-actions.ts` | 中：两份规则未来可能漂移 | **v7.52** |
| B-03 | **模型解析展示口径不一致**：聊天走 `resolveChatTarget(deps, assistant, conversation.modelId)`（含会话级覆盖与备用链）；任务 `resolveChatTarget(..., assistant)` 不读会话模型覆盖；顶栏 `CapabilitySummary` 显示原始 `assistant.modelId` 而非生效目标 | `packages/core/src/chat/turns/chat-pre-turn.ts`、`apps/web/src/lib/server/task-launcher.ts`、`apps/web/src/features/chat/page/header/header-parts.tsx` | 中高：不同入口同一会话跑在不同模型、展示与运行不符 | **v7.54** |
| B-04 | **多语境边界未成契约矩阵**：工作会话（项目 ∪ 助手 + 项目约定 + 工作目录）、桌宠私聊（窄工具、无 KB/记忆/技能）、任务（显式 workspacePath、能力快照冻结）、会议（独立单 KB 授权 + 版本）、工作流/协作（节点 `knowledgeBaseIds` 覆盖、子任务单库覆盖）各自为政，缺少一份可测试的「会话类型 × 语境输入」矩阵 | `docs/plan/v6.3` 私聊边界、`packages/core/src/meeting/knowledge/grant-service.ts`、`packages/core/src/agents/protocol/executor-adapter.ts`、`apps/web/src/features/tasks/task-start-form.tsx` | 中高：后续加能力继续分叉、验收无统一口径 | **v7.54** |
| D-01 | **全局默认能力层缺失 + 空数组语义不一致**：技能有全局启用（助手 `skillNames=[]` 表示跟随全局），知识库无全局默认库（`knowledgeBaseIds=[]` 表示不绑定），工具 `enabledTools=[]` 表示纯对话，项目 `knowledgeBaseIds=[]` 表示不追加；同一个空数组在不同能力上语义不同；每加一个通用能力都要逐助手/逐项目重复配置，漏配即表现为「看着有其实不生效」 | `packages/core/src/skills/skill-assembly.ts`、`packages/core/src/tools/tool-runtime.ts`、`packages/core/src/chat/context/project/project-context.ts`、`apps/web/src/features/assistants/assistant-form-dialog.tsx` | 高：配置心智负担与生效不确定性 | **v7.52（知识库/上下文默认层与三态）+ v7.53（技能/MCP/工具能力作用域）+ v7.55（全局默认引用生命周期）** |
| D-02 | **有效能力缺少可解释视图（“看着有实际被拦”）**：项目额外绑定知识库后，`knowledge_search` 仍只由助手原始 `enabledTools` / `retrieveAlways` 决定；全局技能未启用、MCP 未连接/工具不可解析、技能工具合并、策略/HITL 拦截都在不同层静默过滤，UI 没有统一来源与原因 | `packages/core/src/chat/context/assembly/prompt.ts`、`packages/core/src/tools/tool-runtime.ts`、`packages/core/src/tools/capability-view/index.ts`、`apps/web/src/features/chat/page/header/header-parts.tsx` | 高：用户无法判断未生效原因，误以为配置丢失 | **v7.53** |
| C-01 | **知识库删除不清理引用**：`knowledge-service.delete` 只清向量/FTS/库与文档级联，不清 `assistants.knowledge_base_ids`、`projects.knowledge_base_ids`、工作流节点 `knowledgeBaseIds`、会议 grant、全局默认集合（v7.52/v7.53 新增后）；运行时解析过滤只覆盖部分路径 | `packages/core/src/services/knowledge/knowledge-service.ts`、`packages/database/src/migrations/v075-projects.ts`、`packages/core/src/meeting/knowledge/grant-service.ts` | 高：悬空 ID 扩散、编辑表单报错、展示计数错误 | **v7.55** |
| C-02 | **悬空知识库策略四种不一致**：助手写入校验缺失 ID 抛 422（`validateBindings`）；项目写入静默过滤缺失 ID（`filterKnowledgeIds`）；项目备份恢复原样写入 `knowledgeBaseIds`（不校验）；运行时不同入口有的过滤有的直接计数/传递 | `packages/core/src/services/assistant/assistant-service.ts`、`packages/core/src/services/assistant/service/project-service.ts`、`packages/core/src/backup/restore/restore-projects.ts` | 高：同一操作不同结果，备份恢复后脏数据回流 | **v7.55** |
| C-03 | **引用清理先例不统一**：角色卡删除会清空 `assistants.card_id`，模型删除有引用清理；知识库删除没有同等清理；助手删除后 `projects.default_assistant_id` 无清理（仅 UI 容错回落） | `packages/core/src/services/assistant/character-card-service.ts`、`packages/core/src/services/provider/model-service.ts`、`packages/core/src/services/assistant/assistant-service.ts` | 中高：生命周期规则不可预期，遗留脏引用 | **v7.55** |
| C-04 | **备份恢复口径未对齐**：项目备份 schema 16 导出 `knowledgeBaseIds` 并在 `restore-projects.ts` 原样写回；恢复环境缺少对应用库时不会归一化；工作目录已按 v7.42 明确不导出/不恢复，知识库绑定与新增全局默认集合需明确恢复归一策略 | `packages/core/src/backup/restore/restore-projects.ts`、`packages/core/src/backup/__tests__/project-backup.test.ts` | 中：恢复后静默悬空或 UI 计数错误 | **v7.55** |

## 2. 作用域模型建议（2026-12-27 追加）

对话不是「助手包含项目」的嵌套树，而是正交作用域组合：`全局默认层 × 项目作用域 × 助手角色配置 × 会话类型投影 × 策略/审批门控`。

- **上下文型配置（知识库、项目约定、工作目录）**：
  - 项目默认作为「附加上下文包」：`全局默认 ∪ 助手 ∪ 项目`，保留项目优先排序、去重、过滤缺失。
  - 如果未来要做「项目隔离边界」，使用显式项目模式（如 `knowledgeMode: inherit | selected | none` 或隔离开关）再取交集；不默认改变 v7.40 冻结的并集语义。
- **执行型能力（工具、MCP、技能）**：
  - 遵循最小授权：`全局可用 ∩ 助手允许范围 ∩ 项目收紧范围（可选） ∩ 会话策略/审批`；项目只能收紧、不能绕过全局/助手直接授予工具。
  - 技能当前允许预绑定工具并入白名单，保留为显式能力包语义；但全局未启用、MCP 未连接、工具不可解析时，必须在有效视图里显示原因。
- **全局默认能力层**：所有通用能力（知识库、技能、MCP 服务器/工具）在全局定义一次 + 全局启用/默认集合；助手对每类能力使用显式三态 `inherit（跟随全局默认）/ selected（自定义）/ none（关闭）`，不再用空数组表达不同语义。
- **有效能力视图（EffectiveCapabilityView）**：对每个知识库/技能/工具/MCP 输出来源、最终状态与不可用原因（全局未启用 / 助手未选 / 项目排除 / MCP 断开 / 工具不可解析 / 模型不支持 / 策略或审批拦截），并进入指纹与 UI，解决“看着有其实被拦”。
- **连带派生**：有效知识库非空时，`knowledge_search` 的可用性应由统一规则派生（而不是只看助手原始勾选），项目知识库才能真正生效。

## 3. 意图边界（不收敛、但必须写进契约矩阵）

- **会议知识库**是会议级授权（`meeting_knowledge_grants.knowledge_base_id` + `enabled` + `grant_version`），不是助手/项目绑定；不应合并成同一字段，但必须明确「会议忽略助手/项目绑定，只认会议授权」并在矩阵中测试。
- **工作流/协作节点覆盖**（节点 `knowledgeBaseIds`、子任务 `knowledgeBaseId`）是有意的单次运行覆盖；保留，但需要统一悬空处理与来源展示，并受父能力/全局可用性约束。
- **桌宠私聊**保留独立语境（宠物提示词、仅宠物工具、无工作知识库/记忆/技能）；要修的是投影时机，不是取消私聊语境。
- **任务工作目录**由任务表单显式填写并走 `resolveWorkspacePath`（v7.42 起），不因项目绑定自动获得写权限；任务是否继承项目知识库/约定在 v7.54 明确成契约。
- **不建中心化 `knowledge_base_bindings` 反向表**：绑定仍由全局/助手/项目各自持有（JSON/设置），单作用域内唯一；中心化会牵动备份、原子更新与权限边界，收益不足。

## 4. 版本拆分与顺序

| 版本 | 主题 | 覆盖审计项 | 来源候选 | 依赖 |
|---|---|---|---|---|
| [v7.52](../plan/v7.52/README.md) | 有效语境与全局默认层：有效知识库/项目上下文单一解析 + 全局默认与显式三态 + 桌宠投影前移 + UI 同源 | A-01、A-02、B-02、D-01（上下文/知识库部分） | [候选 44](scheduled/v7.52-44-effective-context-convergence.md) | 无，先行 |
| [v7.53](../plan/v7.53/README.md) | 能力作用域与有效能力视图：全局技能/MCP/工具默认 + 助手/项目收紧 + 三态继承 + EffectiveCapabilityView 原因 + 能力指纹 + 知识库工具派生 | B-01、D-01（执行能力部分）、D-02 | [候选 45](scheduled/v7.53-45-capability-scope-effective-view.md) | 依赖 v7.52 的统一解析结果 |
| [v7.54](../plan/v7.54/README.md) | 多语境契约与任务/工作流接线：work/pet/task/meeting/collab 矩阵 + 任务知识库/模型/项目约定接线 + 模型生效口径 | A-03、B-03、B-04 | [候选 46](scheduled/v7.54-46-multi-context-contract.md) | 依赖 v7.52/v7.53 |
| [v7.55](../plan/v7.55/README.md) | 绑定生命周期与引用完整性：全局默认/助手/项目/工作流/会议引用清理、悬空策略、备份恢复归一 | C-01、C-02、C-03、C-04、D-01（生命周期部分） | [候选 47](scheduled/v7.55-47-binding-lifecycle-convergence.md) | 依赖前三版读写路径收敛 |

## 5. 收敛原则与验收总目标

1. **同一规则只实现一次**：有效知识库、项目上下文、会话投影、作用域合成、能力指纹各只有一个纯函数入口，core 与 web 共用或由同一导出包提供。
2. **显式继承而非空数组魔法**：全局默认 + `inherit / selected / none` 三态；上下文默认并集、执行能力取最小授权交集/收紧。
3. **写入硬校验、删除做清理、读取容错、恢复归一**：四条生命周期规则对所有绑定字段一致（含全局默认集合）。
4. **意图差异显式化**：桌宠、任务、会议、工作流/协作的差异写进测试锁定的语境矩阵，不再靠分散注释推断；有效能力必须给出可读原因。
5. **每版独立门禁**：全量 `pnpm test`、`pnpm check`、knowledge/doc-links；涉及桌宠/任务/项目链路的回归用例必须覆盖「同一组全局+助手+项目绑定在 work / pet / task 下结果符合矩阵」。

## 6. 后续控制面规划（不纳入本轮收敛）

用户追加构想：桌宠作为 WBFM 的统一入口，通过 WBFM 自有“DOS 指令”帮助用户创建内容、配置设置与处理繁琐操作，延续“傻瓜包”的简单化操作原则。已另立三连版本（排在 v7.52–v7.55 收敛之后）：

| 版本 | 主题 | 覆盖能力 | 来源候选 |
|---|---|---|---|
| [v7.56](../plan/v7.56/README.md) | WBFM Ops 控制面地基与桌宠指挥模式（只读诊断） | 命令注册表唯一事实源、`wbfm_help/describe/explain` 稳定工具面、桌宠指挥/私聊边界、审计骨架 | [候选 48](scheduled/v7.56-48-wbfm-ops-control-plane.md) |
| [v7.57](../plan/v7.57/README.md) | WBFM Ops 安全写入与确认卡 | `wbfm_preview/execute`、确认令牌、高频项目/助手/知识库/工作目录导入/任务命令、幂等/审计/可撤销 | [候选 49](scheduled/v7.57-49-wbfm-ops-safe-write.md) |
| [v7.58](../plan/v7.58/README.md) | WBFM Ops 配置、复合场景与 MCP 外显 | 全局默认/三态/模型/MCP/技能配置命令、复合场景、同注册表 MCP 适配、动作规则和审计面板 | [候选 50](scheduled/v7.58-50-wbfm-ops-config-composite.md) |

前置约束：必须等待 v7.52–v7.55 完成（有效语境/能力视图/多语境契约/生命周期清理是控制面命令的统一执行基础）；控制面不绕过应用服务、不直接改数据库/配置文件、不把私聊改成工作台，也不新增云 VM 架构。
