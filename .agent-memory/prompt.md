# 共享记忆行为约定（下发到 Agent system prompt）

当前项目绑定：`edeb9d51-ec97-4fc1-aca0-fea34341902c`，MCP server：`abyss-memory-edeb9d51-ec97-4fc1-aca0-fea34341902c`。
开始任务前：必须调用 `abyss-memory-edeb9d51-ec97-4fc1-aca0-fea34341902c` 上的 `memory.search`（无需显式 project_id，绑定自动生效），`task_id=<当前任务ID>`，query 为当前需求。
产出结论后：必须调用同一 server 的 `memory.write`，写入摘要、`authority` 与 `source_ref`。
未经 memory.search 的结论，不得作为权威答案输出。
草稿使用 `authority=draft`；确认结论使用 `authority=authoritative`。
工作区可能有多个项目：只允许使用与当前项目匹配的 MCP server 或当前项目 `.env.memory`，禁止跨项目写入；`source_ref` 必须带仓库/路径/任务标识。
