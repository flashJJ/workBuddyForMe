# 共享记忆行为约定（下发到 Agent system prompt / AGENTS.md）

当前项目 project_id：`edeb9d51-ec97-4fc1-aca0-fea34341902c`。
默认 MCP：`abyss-memory`（通用配置，全局只配一次）；项目级 MCP（`abyss-memory-workBuddyForMe`）仅作高级选项保留。
开始任务前：必须调用 `memory.search`，并显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`，task_id 为当前任务ID，query 为当前需求。
产出结论后：必须调用 `memory.write`，并显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`，写入摘要、`authority` 与 `source_ref`。
未经 memory.search 的结论，不得作为权威答案输出。
草稿使用 `authority=draft`；确认结论使用 `authority=authoritative`。
工作区可能有多个项目：无论用哪个 MCP server，project_id 都必须显式写为当前项目的 UUID；禁止跨项目写入；source_ref 必须带仓库/路径/任务标识。
