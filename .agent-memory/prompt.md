# 共享记忆行为约定（下发到 Agent system prompt / AGENTS.md）

当前项目 project_id：`edeb9d51-ec97-4fc1-aca0-fea34341902c`。
默认 MCP：`abyss-memory`（通用配置，全局只配一次）；项目级 MCP（`abyss-memory-workBuddyForMe`）仅作高级选项保留。
开始任务前：必须调用 `memory.search`，并显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`，task_id 为当前任务ID，query 为当前需求。
产出结论后：必须调用 `memory.write`，并显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`，写入摘要、`authority` 与 `source_ref`。
未经 memory.search 的结论，不得作为权威答案输出。
写归属：project_id 只写当前项目；要让别的项目读到，显式传 related_project_ids（每个关联项目需 editor 权限）。
读共享：三层过滤是 AND——tenant + (project_id 或 related_project_ids 命中)；authority（默认只 authoritative，draft 需 include_draft）；visibility=global 或 group_id 命中或 acl 含当前鉴权用户；visibility=global 不能绕过项目层。AND 0 命中时会降级 OR 再降级 2 字 bigram，结果更宽但过滤不变。
读单条与过滤：memory.get 按 id 读一条；memory.search 支持 id / source_ref / tags / offset / top_k 过滤与分页。
跨 agent：缺省 group_id 落鉴权用户；同组互通需显式传同一 group_id；agent_id 只是组名 fallback，不是身份。
草稿使用 `authority=draft`；确认结论使用 `authority=authoritative`。
工作区可能有多个项目：无论用哪个 MCP server，project_id 都必须显式写为当前项目的 UUID；禁止以其他项目作为主归属写入；source_ref 必须带仓库/路径/任务标识。
